import { afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import * as schema from '@/lib/db/schema';

const migrations = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
});
/** The exact schema `migrate()` builds, replayed in one round trip instead of all 28 migrations. */
const migratedSchema = [
  'CREATE SCHEMA IF NOT EXISTS drizzle;',
  'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);',
  ...migrations.flatMap((migration) => migration.sql),
  ...migrations.map((migration) => `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${migration.hash}', ${migration.folderMillis});`),
].join('\n');
const reset = `DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; ${migratedSchema}`;

/** Share only the engine. Tests change constraints as well as rows, so rebuild both schemas. */
export function testDatabase(queries?: string[]) {
  const memory = new PGlite();
  const db = drizzle(memory, {
    schema,
    logger: queries && { logQuery: (query) => queries.push(query) },
  });
  beforeEach(async () => {
    await memory.exec(reset);
    if (queries) queries.length = 0;
  });
  afterAll(() => memory.close());
  return db;
}
