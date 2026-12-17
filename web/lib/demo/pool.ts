import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { assertDemoRuntimeConfig, demoDatabaseUrl, isDemoMode } from './mode';
import {
  DEMO_CACHE_MS, DemoStore, assertDemoDatabaseSafe, demoVisitorSchemaName, isDemoSchemaName,
  type DemoDatabase,
} from './store';

const DEMO_POOL_MAX = 5;
const DEMO_POOL_IDLE_MS = 10_000;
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
      '57P01', '57P02', '57P03', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT',
      'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED',
    ].includes(code)) return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /Connection terminated|connection error|Client has encountered a connection error|server closed the connection|terminating connection/i.test(message);
}

/**
 * One pg.Pool for demo visitors. It extends pg.Pool so drizzle's node-postgres driver treats it as
 * a pool and gives each transaction a single checked-out connection (instanceof Pool). On every
 * checkout it resolves the visitor, ensures the visitor's schema, runs SET search_path to only
 * that schema, and handles one retry on a dead idle socket.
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

  /** Creates a raw connection without the visitor search_path, for registry and schema work. */
  private rawConnect(): Promise<PoolClient> {
    return super.connect();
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
    let connectionRetries = 0;
    let schemaRetries = 0;
    for (;;) {
      const client = await this.rawConnect();
      let missing = false;
      try {
        const schemaName = state.schema;
        if (!isDemoSchemaName(schemaName)) throw new Error('The demo schema name is invalid.');
        await client.query(`SET search_path TO "${schemaName}"`);
        if (state.verify) {
          const result = await client.query<{ schema: string | null }>('SELECT current_schema() AS schema');
          if (result.rows[0]?.schema !== schemaName) missing = true;
        }
        if (!missing) return client;
      } catch (error) {
        this.destroyClient(client, error);
        if (isConnectionError(error) && connectionRetries === 0) {
          connectionRetries += 1;
          continue;
        }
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

/** Called at server start from instrumentation, and again safely on first use. */
export async function prepareDemoRuntime(): Promise<void> {
  assertDemoRuntimeConfig();
  if (!isDemoMode()) return;
  await getDemoPool().start();
}

export async function resetDemoRuntimeForTests(): Promise<void> {
  const shared = globalThis as Record<string, unknown>;
  const pool = shared[POOL_STATE_KEY] as DemoPool | undefined;
  delete shared[POOL_STATE_KEY];
  if (pool) await pool.end();
}

