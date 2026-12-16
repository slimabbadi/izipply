import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '@/lib/db/schema';

/**
 * A fresh in-memory database already migrated by the Vitest global setup. Tests that need their own
 * schema start from here; only migration tests should create and migrate their own PGlite.
 */
export function freshDb(queries?: string[]) {
  const template = process.env.PGLITE_TEMPLATE_FILE;
  if (!template) throw new Error('The PGlite template is missing: run the web tests through Vitest.');
  const memory = new PGlite({ loadDataDir: new Blob([readFileSync(template)]) });
  const db = drizzle(memory, {
    schema,
    logger: queries && { logQuery: (query) => queries.push(query) },
  });
  return { memory, db };
}
