import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { accountDatabase } from './accounts';
import { getDemoPool } from '../demo/pool';
import { assertDemoBootConfig, isDemoMode } from '../demo/mode';
import { deploymentMode } from '../deployment';
import { CloudPool } from './cloud-pool';
import * as schema from './schema';

/** What the data functions need; tests pass an in-memory database of the same type. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

// Refuse contradictory demo and real-database settings before any pool is opened.
assertDemoBootConfig();

function cloudDb(): Db {
  const shared = globalThis as { jobfillCloudPool?: CloudPool };
  const pool = (shared.jobfillCloudPool ??= new CloudPool({ connectionString: process.env.DATABASE_URL, max: 5 }, async () => {
    const { cloudUserId } = await import('../auth');
    return cloudUserId();
  }));
  return drizzle(pool, { schema });
}

function demoDb(): Db {
  // The DemoPool reads no DEMO_* variables until a server starts or a query runs, so next build works with them unset.
  return drizzle(getDemoPool(), { schema });
}

export const accountDb: Db = isDemoMode() ? demoDb() : accountDatabase();
export const db: Db = deploymentMode() === 'cloud' ? cloudDb() : accountDb;
