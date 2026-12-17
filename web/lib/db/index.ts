import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { getDemoPool } from '../demo/pool';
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

function demoDb(): Db {
  // The DemoPool reads no DEMO_* variables until a server starts or a query runs, so next build works with them unset.
  return drizzle(getDemoPool(), { schema });
}

export const db: Db = isDemoMode() ? demoDb() : postgresDb();
