import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { Db } from '../db';
import * as schema from '../db/schema';
import { DEMO_SEED_VERSION, seedDemoDb } from './seed';

/** How many visitor schemas one demo database keeps before idle ones are evicted. */
export const DEFAULT_MAX_VISITORS = 200;
/** A visitor's schema is dropped after this long without a request. */
export const DEMO_IDLE_MS = 2 * 60 * 60_000;
/** How long a process remembers a visitor's schema before touching its registry row again. */
export const DEMO_CACHE_MS = 5 * 60_000;
/**
 * Crawlers that only ever made one request become evictable after this idle time. Longer than DEMO_CACHE_MS:
 * a process records a visitor again only when its cache expires, so an active reader can look idle until then.
 */
export const DEMO_CRAWLER_IDLE_MS = DEMO_CACHE_MS + 60_000;
/** Any other visitor becomes evictable after this idle time when the demo is at its cap. */
export const DEMO_EVICT_IDLE_MS = 10 * 60_000;
/** The most idle schemas one cleanup pass drops. */
export const DEMO_CLEANUP_BATCH = 5;

export const DEMO_META_SCHEMA = 'demo_meta';
export const DEMO_SCHEMA_PATTERN = /^demo_v_[0-9a-f]{32}$/;
const REGISTRY_TABLE = `${DEMO_META_SCHEMA}.visitors`;
const MIGRATION_CACHE_KEY = '__jobfillDemoMigrations';

export interface DemoQueryResult {
  rows: unknown[];
}

/** One checked-out connection, as much as the demo store needs from pg or PGlite. */
export interface DemoConnection {
  query(text: string, params?: unknown[]): Promise<DemoQueryResult>;
  release(error?: unknown): void;
}

/** A small connection source the store runs its SQL through; production wraps a pg Pool, tests wrap PGlite. */
export interface DemoDatabase {
  connect(): Promise<DemoConnection>;
}

export interface DemoMigrations {
  /** Hash of the migration files and the seed version; a change recreates a visitor schema. */
  version: string;
  /** Drizzle's statements in journal order, still unqualified with `"public".` references. */
  statements: string[];
}

export function demoMaxVisitors(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.JOBFILL_DEMO_VISITORS ?? '');
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_VISITORS;
}

/** `demo_v_<sha256(visitorId)[:32]>`; the raw visitor id is never stored. */
export function demoVisitorSchemaName(visitorId: string): string {
  if (!visitorId) throw new Error('A demo visitor id is required.');
  const hash = createHash('sha256').update(visitorId).digest('hex');
  return `demo_v_${hash.slice(0, 32)}`;
}

export function isDemoSchemaName(value: unknown): value is string {
  return typeof value === 'string' && DEMO_SCHEMA_PATTERN.test(value);
}

/** Refuses any schema name not made by demoVisitorSchemaName before it is interpolated into SQL. */
export function assertDemoSchemaName(value: unknown): asserts value is string {
  if (!isDemoSchemaName(value)) {
    throw new Error('The demo schema name does not match demo_v_<32 hex characters>.');
  }
}

function quoteDemoSchema(value: string): string {
  assertDemoSchemaName(value);
  return `"${value}"`;
}

function advisoryLockKey(domain: string, value: string): string {
  const digest = createHash('sha256').update(`${domain}:${value}`).digest();
  return BigInt.asIntN(64, digest.readBigUInt64BE(0)).toString();
}

function migrationsFolder(): string {
  const override = process.env.JOBFILL_DRIZZLE_DIR?.trim();
  if (override) return resolve(override);
  const candidates = [resolve(process.cwd(), 'drizzle'), resolve(process.cwd(), 'web', 'drizzle')];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('The Drizzle migrations folder could not be found for demo mode.');
  return found;
}

interface JournalEntry {
  tag: string;
}

function readJournal(folder: string): JournalEntry[] {
  const path = resolve(folder, 'meta', '_journal.json');
  if (!existsSync(path)) throw new Error(`The Drizzle journal could not be found at ${path}.`);
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries?: JournalEntry[] };
  if (!Array.isArray(journal.entries)) throw new Error('The Drizzle journal has no entries.');
  return journal.entries;
}

interface MigrationCache {
  folder: string;
  seedVersion: string;
  migrations: DemoMigrations;
}

/** Reads the migration files once per process and hashes them together with the seed version. */
export function loadDemoMigrations(options: { folder?: string; seedVersion?: string } = {}): DemoMigrations {
  const folder = options.folder ?? migrationsFolder();
  const seedVersion = options.seedVersion ?? DEMO_SEED_VERSION;
  const shared = globalThis as Record<string, unknown>;
  const cached = shared[MIGRATION_CACHE_KEY] as MigrationCache | undefined;
  if (cached && cached.folder === folder && cached.seedVersion === seedVersion) return cached.migrations;

  const journal = readJournal(folder);
  const statements: string[] = [];
  const version = createHash('sha256').update(seedVersion);
  for (const entry of journal) {
    const path = resolve(folder, `${entry.tag}.sql`);
    if (!existsSync(path)) throw new Error(`The Drizzle migration ${entry.tag}.sql is missing from ${folder}.`);
    const raw = readFileSync(path, 'utf8');
    version.update('\0').update(entry.tag).update('\0').update(raw);
    for (const statement of raw.split('--> statement-breakpoint')) {
      const trimmed = statement.trim();
      if (trimmed) statements.push(trimmed);
    }
  }
  const migrations: DemoMigrations = { version: version.digest('hex'), statements };
  shared[MIGRATION_CACHE_KEY] = { folder, seedVersion, migrations };
  return migrations;
}

/** The Drizzle schema migration for one visitor schema as one multi-statement SQL string. */
export function renderDemoSchemaSql(migrations: DemoMigrations, schemaName: string): string {
  const quoted = quoteDemoSchema(schemaName);
  const sql = migrations.statements
    .map((statement) => statement.replaceAll('"public".', `${quoted}.`))
    .map((statement) => (statement.endsWith(';') ? statement : `${statement};`))
    .join('\n');
  if (/public/i.test(sql)) {
    throw new Error('A demo migration still refers to the public schema after rewriting.');
  }
  return sql;
}

/**
 * Refuses a database that already holds a real izipply installation: demo schemas live beside
 * `public`, so a `public.jobs` table means the URL points at the wrong database.
 */
export async function assertDemoDatabaseSafe(db: DemoDatabase): Promise<void> {
  const connection = await db.connect();
  try {
    const result = await connection.query("SELECT to_regclass('public.jobs')::text AS name");
    const row = result.rows[0] as { name?: string | null } | undefined;
    if (row?.name) {
      throw new Error(
        'The demo database already has public.jobs, so it looks like a real izipply installation. '
        + 'Point DEMO_DATABASE_URL_UNPOOLED or DEMO_DATABASE_URL at a dedicated empty database.',
      );
    }
  } finally {
    connection.release();
  }
}

/** Drizzle's node-postgres driver needs a pg-style query client; this adapts the store's small interface to it. */
function drizzleClientFor(connection: DemoConnection) {
  return {
    query(query: string | { text: string }, params?: unknown[]) {
      const text = typeof query === 'string' ? query : query.text;
      return connection.query(text, params);
    },
  };
}

export interface DemoStoreOptions {
  migrations?: DemoMigrations;
  maxVisitors?: number;
  seed?: (db: Db, now: Date) => Promise<void>;
}

/** The SQL steps for per-visitor demo schemas, the visitor registry, cleanup and cap enforcement. */
export class DemoStore {
  private readonly customMigrations?: DemoMigrations;
  private readonly maxVisitors?: number;
  private readonly seed: (db: Db, now: Date) => Promise<void>;
  private migrationsValue?: DemoMigrations;
  private registryReady?: Promise<void>;

  constructor(options: DemoStoreOptions = {}) {
    this.customMigrations = options.migrations;
    this.maxVisitors = options.maxVisitors;
    this.seed = options.seed ?? ((db, now) => seedDemoDb(db, now, { transaction: false }));
  }

  get migrations(): DemoMigrations {
    this.migrationsValue ??= this.customMigrations ?? loadDemoMigrations();
    return this.migrationsValue;
  }

  get version(): string {
    return this.migrations.version;
  }

  private async withTransaction<T>(db: DemoDatabase, work: (connection: DemoConnection) => Promise<T>): Promise<T> {
    const connection = await db.connect();
    let broken = false;
    try {
      await connection.query('BEGIN');
      const result = await work(connection);
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      broken = true;
      try {
        await connection.query('ROLLBACK');
        broken = false;
      } catch {
        // The connection is already unusable; release discards it.
      }
      throw error;
    } finally {
      connection.release(broken ? new Error('The demo store transaction failed.') : undefined);
    }
  }

  private ensureRegistry(db: DemoDatabase): Promise<void> {
    if (!this.registryReady) {
      this.registryReady = this.createRegistry(db).catch((error: unknown) => {
        this.registryReady = undefined;
        throw error;
      });
    }
    return this.registryReady;
  }

  private async createRegistry(db: DemoDatabase): Promise<void> {
    await this.withTransaction(db, async (connection) => {
      await connection.query('SELECT pg_advisory_xact_lock($1::bigint)', [advisoryLockKey('demo-registry', 'meta')]);
      await connection.query(`CREATE SCHEMA IF NOT EXISTS ${DEMO_META_SCHEMA}`);
      await connection.query(
        `CREATE TABLE IF NOT EXISTS ${REGISTRY_TABLE} (
          "schema" text PRIMARY KEY,
          version text NOT NULL,
          created_at timestamptz NOT NULL,
          last_used_at timestamptz NOT NULL,
          hits integer NOT NULL
        )`,
      );
    });
  }

  private async dropRegisteredSchema(connection: DemoConnection, schemaName: unknown): Promise<boolean> {
    if (!isDemoSchemaName(schemaName)) return false;
    const removed = await connection.query(
      `DELETE FROM ${REGISTRY_TABLE} WHERE "schema" = $1 RETURNING "schema"`,
      [schemaName],
    );
    if (removed.rows.length === 0) return false;
    await connection.query(`DROP SCHEMA IF EXISTS ${quoteDemoSchema(schemaName)} CASCADE`);
    return true;
  }

  private async enforceCap(connection: DemoConnection, currentSchema: string, now: number): Promise<void> {
    const max = this.maxVisitors ?? demoMaxVisitors();
    await connection.query('SELECT pg_advisory_xact_lock($1::bigint)', [advisoryLockKey('demo-cap', 'all')]);
    const counted = await connection.query(`SELECT count(*)::int AS count FROM ${REGISTRY_TABLE}`);
    const count = Number((counted.rows[0] as { count?: number } | undefined)?.count ?? 0);
    if (count <= max) return;

    const needed = count - max;
    const crawlerCutoff = new Date(now - DEMO_CRAWLER_IDLE_MS).toISOString();
    const idleCutoff = new Date(now - DEMO_EVICT_IDLE_MS).toISOString();
    const candidates = await connection.query(
      `SELECT "schema" FROM ${REGISTRY_TABLE}
       WHERE "schema" <> $1
         AND ((hits = 1 AND last_used_at < $2) OR last_used_at < $3)
       ORDER BY CASE WHEN hits = 1 AND last_used_at < $2 THEN 0 ELSE 1 END, last_used_at ASC
       LIMIT $4 FOR UPDATE SKIP LOCKED`,
      [currentSchema, crawlerCutoff, idleCutoff, needed],
    );
    const rows = candidates.rows as { schema: unknown }[];
    if (rows.length < needed) {
      throw new Error(
        `The demo has reached its limit of ${max} visitors, and none is idle enough to evict right now. `
        + 'Try again in a few minutes.',
      );
    }
    for (const row of rows) await this.dropRegisteredSchema(connection, row.schema);
  }

  /** Finds or creates the visitor's schema, recreating it when the version changed or the schema disappeared. */
  async ensureVisitor(db: DemoDatabase, visitorId: string, now = Date.now()): Promise<{ schema: string; created: boolean }> {
    const schemaName = demoVisitorSchemaName(visitorId);
    await this.ensureRegistry(db);
    const version = this.version;
    return this.withTransaction(db, async (connection) => {
      await connection.query('SELECT pg_advisory_xact_lock($1::bigint)', [advisoryLockKey('demo-visitor', schemaName)]);
      const existing = await connection.query(
        `SELECT version, to_regnamespace($1) IS NOT NULL AS schema_exists
         FROM ${REGISTRY_TABLE} WHERE "schema" = $2 FOR UPDATE`,
        [schemaName, schemaName],
      );
      const row = existing.rows[0] as { version?: string; schema_exists?: boolean } | undefined;
      if (row && row.version === version && row.schema_exists === true) {
        await connection.query(
          `UPDATE ${REGISTRY_TABLE} SET last_used_at = $1, hits = hits + 1 WHERE "schema" = $2`,
          [new Date(now).toISOString(), schemaName],
        );
        return { schema: schemaName, created: false };
      }

      const quoted = quoteDemoSchema(schemaName);
      await connection.query(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`);
      await connection.query(`CREATE SCHEMA ${quoted}`);
      await connection.query(`SET LOCAL search_path TO ${quoted}`);
      await connection.query(renderDemoSchemaSql(this.migrations, schemaName));
      const seedDb = drizzle(drizzleClientFor(connection) as unknown as Pool, { schema }) as unknown as Db;
      await this.seed(seedDb, new Date(now));
      await connection.query(
        `INSERT INTO ${REGISTRY_TABLE} ("schema", version, created_at, last_used_at, hits)
         VALUES ($1, $2, $3, $3, 1)
         ON CONFLICT ("schema") DO UPDATE SET
           version = EXCLUDED.version,
           created_at = EXCLUDED.created_at,
           last_used_at = EXCLUDED.last_used_at,
           hits = 1`,
        [schemaName, version, new Date(now).toISOString()],
      );
      await this.enforceCap(connection, schemaName, now);
      return { schema: schemaName, created: true };
    });
  }

  /** Drops up to five registered schemas idle for more than two hours; only ever runs from a creation. */
  async cleanupIdle(db: DemoDatabase, now = Date.now(), limit = DEMO_CLEANUP_BATCH): Promise<number> {
    const bound = Math.min(Math.max(0, Math.trunc(limit)), DEMO_CLEANUP_BATCH);
    if (bound === 0) return 0;
    await this.ensureRegistry(db);
    return this.withTransaction(db, async (connection) => {
      const cutoff = new Date(now - DEMO_IDLE_MS).toISOString();
      const candidates = await connection.query(
        `SELECT "schema" FROM ${REGISTRY_TABLE}
         WHERE last_used_at < $1
         ORDER BY last_used_at ASC
         LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [cutoff, bound],
      );
      let dropped = 0;
      for (const row of candidates.rows as { schema: unknown }[]) {
        if (await this.dropRegisteredSchema(connection, row.schema)) dropped += 1;
      }
      return dropped;
    });
  }
}
