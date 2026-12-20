import { afterAll, beforeAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import * as schema from '@/lib/db/schema';

const migrations = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
});
/** The exact schema `migrate()` builds, replayed in one round trip instead of running migration by migration. */
const migratedSchema = [
  'CREATE SCHEMA IF NOT EXISTS drizzle;',
  'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);',
  ...migrations.flatMap((migration) => migration.sql),
  ...migrations.map((migration) => `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${migration.hash}', ${migration.folderMillis});`),
].join('\n');
const rebuild = `DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; ${migratedSchema}`;

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

export type TestDatabaseOptions = {
  /** Rebuild both schemas before every test, for a file whose tests all change tables, constraints, triggers or functions. */
  rebuildSchema?: boolean;
};

export type TestDatabase = PgliteDatabase<typeof schema> & {
  $client: PGlite;
  /** Call at the start of a test that changes tables, constraints, triggers or functions directly. */
  markSchemaMutating: () => void;
};

/**
 * Share only the engine. By default the migrated schema is built once and every test is reset with
 * TRUNCATE ... RESTART IDENTITY CASCADE and restarted sequences, which keeps the schema objects
 * while clearing rows. DDL-mutating tests either call `markSchemaMutating()` or use the file-wide
 * `rebuildSchema` option to rebuild both schemas before the next test.
 */
export function testDatabase(queries?: string[], options: TestDatabaseOptions = {}): TestDatabase {
  const memory = new PGlite();
  const db = drizzle(memory, {
    schema,
    logger: queries && { logQuery: (query) => queries.push(query) },
  });
  let mutatesSchema = false;
  let reset = '';
  beforeAll(async () => {
    if (options.rebuildSchema) return;
    await memory.exec(migratedSchema);
    const tables = await memory.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const sequences = await memory.query<{ sequencename: string }>(
      "SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename",
    );
    const seeded: string[] = [];
    for (const { tablename } of tables.rows) {
      const { rows: [count] } = await memory.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM "public".${quote(tablename)}`,
      );
      if (!count?.count) continue;
      const snapshot = `fixture_seed_${tablename}`;
      await memory.exec(`CREATE TEMP TABLE ${quote(snapshot)} AS TABLE "public".${quote(tablename)};`);
      seeded.push(tablename);
    }
    reset = [
      tables.rows.length
        ? `TRUNCATE TABLE ${tables.rows.map(({ tablename }) => `"public".${quote(tablename)}`).join(', ')} RESTART IDENTITY CASCADE;`
        : '',
      // RESTART IDENTITY only resets table-owned sequences; standalone ones like job_sync_revision need this.
      ...sequences.rows.map(({ sequencename }) => `ALTER SEQUENCE "public".${quote(sequencename)} RESTART WITH 1;`),
      // Migrations seed rows (app_settings 'app'), so restore the snapshot taken right after migrating.
      ...seeded.map((tablename) => `INSERT INTO "public".${quote(tablename)} SELECT * FROM pg_temp.${quote(`fixture_seed_${tablename}`)};`),
    ].filter(Boolean).join('\n');
  });
  beforeEach(async () => {
    await memory.exec(options.rebuildSchema || mutatesSchema ? rebuild : reset);
    mutatesSchema = false;
    if (queries) queries.length = 0;
  });
  afterAll(() => memory.close());
  return Object.assign(db, { markSchemaMutating: () => { mutatesSchema = true; } });
}
