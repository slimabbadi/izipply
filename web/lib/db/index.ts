import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { getDemoPool } from '../demo/pool';
import { assertDemoBootConfig, isDemoMode } from '../demo/mode';
import { logError } from '../telemetry';
import * as schema from './schema';

/** What the data functions need; tests pass an in-memory database of the same type. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

// Refuse contradictory demo and real-database settings before any pool is opened.
assertDemoBootConfig();

function postgresDb(): Db {
  // Survives hot reloads, which would otherwise open a new pool each time.
  const shared = globalThis as { jobfillPool?: Pool };
  if (!shared.jobfillPool) {
    const rawMax = Number(process.env.PG_POOL_MAX);
    const max = Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 50 ? rawMax : 10;
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 30_000,
    });
    // Without an error listener, an idle backend disconnect throws an unhandled error event and crashes Node.
    pool.on('error', (error) => {
      logError('db.pool_error', { error: error instanceof Error ? error.message : String(error) });
    });
    shared.jobfillPool = pool;
  }
  return drizzle(shared.jobfillPool, { schema });
}

function demoDb(): Db {
  // The DemoPool reads no DEMO_* variables until a server starts or a query runs, so next build works with them unset.
  return drizzle(getDemoPool(), { schema });
}

export const db: Db = isDemoMode() ? demoDb() : postgresDb();
