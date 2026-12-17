import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { createDemoDb, type DemoQueryClient } from '../demo/db-proxy';
import { assertDemoBootConfig, isDemoMode } from '../demo/mode';
import * as schema from './schema';

/** What the data functions need; tests pass an in-memory database of the same type. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

// Refuse contradictory demo and real-database settings before any pool is opened.
assertDemoBootConfig();

function postgresDb(): Db {
  // Survives hot reloads, which would otherwise open a new pool each time.
  const shared = globalThis as { jobfillPool?: Pool };
  const pool = (shared.jobfillPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
  return drizzle(pool, { schema });
}

let demoModules: Promise<[typeof import('../demo/store'), typeof import('../demo/visitor')]> | undefined;
function demoClient(): Promise<DemoQueryClient> {
  demoModules ??= Promise.all([import('../demo/store'), import('../demo/visitor')]);
  return demoModules.then(async ([{ getDemoClient }, { resolveDemoVisitorId }]) =>
    await getDemoClient(await resolveDemoVisitorId()) as unknown as DemoQueryClient);
}

export const db: Db = isDemoMode() ? createDemoDb(demoClient) : postgresDb();
