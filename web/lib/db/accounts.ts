import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { deploymentMode } from '../deployment';
import { LOCAL_OWNER } from './cloud-pool';
import * as schema from './schema';

/** This pool never handles scoped Cloud board queries. */
export function accountDatabase() {
  const shared = globalThis as { jobfillPool?: Pool };
  const pool = (shared.jobfillPool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    options: deploymentMode() === 'self-hosted' ? '-c app.user_id=' + LOCAL_OWNER : undefined,
  }));
  return drizzle(pool, { schema });
}
