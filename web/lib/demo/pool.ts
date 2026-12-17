import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { demoDatabaseUrl } from './mode';
import {
  DEMO_CACHE_MS, DemoStore, assertDemoDatabaseSafe, demoVisitorSchemaName, isDemoSchemaName,
  type DemoDatabase,
} from './store';

const DEMO_POOL_MAX = 3;
const DEMO_POOL_IDLE_MS = 5_000;
/**
 * Postgres closes idle sessions itself. Vercel freezes an instance between requests, so the pool's own
 * idle timer does not run there, and leftover sessions filled the demo database's memory.
 */
const SESSION_SETUP = "SET idle_session_timeout = '10s'; SET idle_in_transaction_session_timeout = '30s'";
/** Waits before another try when the database refuses new sessions. */
const CONNECT_BACKOFF_MS = [200, 500, 1_200];
const POOL_STATE_KEY = 'jobfillDemoPool';

export interface DemoPoolOptions extends PoolConfig {
  resolveVisitor?: () => Promise<string>;
  store?: DemoStore;
  now?: () => number;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Idle sockets die when Vercel freezes an instance or Neon suspends; only those failures retry. */
export function isConnectionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (code.startsWith('08')) return true;
    if ([
      '57P01', '57P02', '57P03', '57P05', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT',
      'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED',
    ].includes(code)) return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /Connection terminated|connection error|Client has encountered a connection error|server closed the connection|terminating connection/i.test(message);
}

/** The database is starting, or has no room for another session right now. No query has run yet. */
export function isBusyDatabaseError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ((error as { code?: unknown }).code === '53300') return true;
  return error instanceof Error && /Couldn't connect to compute node/i.test(error.message);
}

/**
 * One pg.Pool for demo visitors. It extends pg.Pool so drizzle's node-postgres driver treats it as
 * a pool and gives each transaction a single checked-out connection (instanceof Pool). On every
 * checkout it resolves the visitor, ensures the visitor's schema, runs SET search_path to only
 * that schema, and replaces sessions that died while idle.
 */
export class DemoPool extends Pool {
  private readonly resolveVisitor: () => Promise<string>;
  private readonly store: DemoStore;
  private readonly now: () => number;
  private readonly adminDb: DemoDatabase;
  private readonly known = new Map<string, number>();
  private started?: Promise<void>;

  constructor(options: DemoPoolOptions = {}) {
    const { resolveVisitor, store, now, ...poolConfig } = options;
    super({
      max: DEMO_POOL_MAX,
      idleTimeoutMillis: DEMO_POOL_IDLE_MS,
      allowExitOnIdle: true,
      ...poolConfig,
    });
    this.resolveVisitor = resolveVisitor ?? (async () => {
      const { resolveDemoVisitorId } = await import('./visitor');
      return resolveDemoVisitorId();
    });
    this.store = store ?? new DemoStore();
    this.now = now ?? (() => Date.now());
    this.adminDb = {
      connect: async () => {
        const client = await this.rawConnect();
        return {
          query: (text, params) => client.query(text, params).then((result) => ({ rows: result.rows })),
          release: (error) => client.release(error ? asError(error) : undefined),
        };
      },
    };
    this.on('error', (error) => {
      console.error('Demo database pool error:', error.message);
    });
  }

  /**
   * Checks out a live connection and runs `setup` on it. A pooled session may have died while the instance was
   * frozen; each failed one is discarded, so after `max` of them the next is new.
   */
  private async rawConnect(setup = SESSION_SETUP): Promise<PoolClient> {
    let dead = 0;
    let busy = 0;
    for (;;) {
      let client: PoolClient | undefined;
      try {
        client = await super.connect();
        await client.query(setup);
        return client;
      } catch (error) {
        if (client) this.destroyClient(client, error);
        if (isBusyDatabaseError(error) && busy < CONNECT_BACKOFF_MS.length) {
          const wait = CONNECT_BACKOFF_MS[busy]!;
          busy += 1;
          await new Promise((resolve) => setTimeout(resolve, wait));
        } else if (isConnectionError(error) && dead < (this.options.max ?? DEMO_POOL_MAX)) {
          dead += 1;
        } else {
          throw error;
        }
      }
    }
  }

  /** Validates the demo environment, refuses a real install, and loads the migration files once. */
  start(): Promise<void> {
    if (!this.started) {
      this.started = this.startInternal().catch((error: unknown) => {
        this.started = undefined;
        throw error;
      });
    }
    return this.started;
  }

  private async startInternal(): Promise<void> {
    this.options.connectionString = demoDatabaseUrl();
    await assertDemoDatabaseSafe(this.adminDb);
    if (!this.store.version) throw new Error('The demo migrations have no version.');
  }

  private remember(schemaName: string, now: number): void {
    for (const [name, expires] of this.known) {
      if (expires <= now) this.known.delete(name);
    }
    this.known.set(schemaName, now + DEMO_CACHE_MS);
  }

  private scheduleCleanup(now: number): void {
    this.store.cleanupIdle(this.adminDb, now).catch((error: unknown) => {
      console.error('Demo database cleanup failed:', error instanceof Error ? error.message : String(error));
    });
  }

  private async schemaFor(visitorId: string, now: number): Promise<{ schema: string; verify: boolean }> {
    const schemaName = demoVisitorSchemaName(visitorId);
    const expires = this.known.get(schemaName);
    if (expires !== undefined && expires > now) return { schema: schemaName, verify: true };
    const ensured = await this.store.ensureVisitor(this.adminDb, visitorId, now);
    this.remember(ensured.schema, now);
    if (ensured.created) this.scheduleCleanup(now);
    return { schema: ensured.schema, verify: false };
  }

  private destroyClient(client: PoolClient, error: unknown): void {
    try {
      client.release(asError(error));
    } catch (releaseError: unknown) {
      console.error('Could not discard the failed demo client:', releaseError instanceof Error ? releaseError.message : String(releaseError));
    }
  }

  private async acquireVisitorClient(): Promise<PoolClient> {
    await this.start();
    const visitorId = await this.resolveVisitor();
    if (!visitorId) throw new Error('A demo visitor id is required.');
    let now = this.now();
    let state = await this.schemaFor(visitorId, now);
    let schemaRetries = 0;
    for (;;) {
      const schemaName = state.schema;
      if (!isDemoSchemaName(schemaName)) throw new Error('The demo schema name is invalid.');
      const client = await this.rawConnect(`${SESSION_SETUP}; SET search_path TO "${schemaName}"`);
      let missing = false;
      try {
        if (state.verify) {
          const result = await client.query<{ schema: string | null }>('SELECT current_schema() AS schema');
          if (result.rows[0]?.schema !== schemaName) missing = true;
        }
        if (!missing) return client;
      } catch (error) {
        this.destroyClient(client, error);
        throw error;
      }

      // The cached schema was dropped by cleanup or another process: recreate it and retry once.
      client.release();
      if (schemaRetries >= 1) throw new Error('The demo database schema could not be prepared.');
      schemaRetries += 1;
      now = this.now();
      this.known.delete(state.schema);
      const ensured = await this.store.ensureVisitor(this.adminDb, visitorId, now);
      this.remember(ensured.schema, now);
      if (ensured.created) this.scheduleCleanup(now);
      state = { schema: ensured.schema, verify: false };
    }
  }

  override connect(): Promise<PoolClient>;
  override connect(
    callback: (err: Error | undefined, client: PoolClient | undefined, done: (release?: boolean | Error) => void) => void,
  ): void;
  override connect(
    callback?: (err: Error | undefined, client: PoolClient | undefined, done: (release?: boolean | Error) => void) => void,
  ): Promise<PoolClient> | void {
    if (!callback) return this.acquireVisitorClient();
    this.acquireVisitorClient().then(
      (client) => {
        try {
          callback(undefined, client, client.release);
        } catch (error) {
          this.destroyClient(client, error);
          throw error;
        }
      },
      (error: unknown) => callback(asError(error), undefined, () => {}),
    ).catch((error: unknown) => {
      console.error('The demo pool connect callback failed:', error instanceof Error ? error.message : String(error));
    });
  }
}

/** The one demo pool per process, shared through globalThis across server chunks and hot reloads. */
export function getDemoPool(): DemoPool {
  const shared = globalThis as Record<string, unknown>;
  if (!shared[POOL_STATE_KEY]) shared[POOL_STATE_KEY] = new DemoPool();
  return shared[POOL_STATE_KEY] as DemoPool;
}
