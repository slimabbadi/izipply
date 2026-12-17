import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { Db } from '../db';
import * as schema from '../db/schema';

/** The part of a PGlite client the lazy drizzle client needs. */
export interface DemoQueryClient {
  query(
    query: string,
    params?: unknown[],
    options?: { rowMode?: 'array' | 'object'; parsers?: Record<number, (value: string) => string> },
  ): Promise<{ rows: unknown[] }>;
  transaction?<T>(callback: (client: DemoQueryClient) => Promise<T>): Promise<T>;
}

interface QueryConfig {
  text: string;
  rowMode?: 'array' | 'object';
}

// Same raw drivers' treatment as the PGlite drizzle driver: timestamps, dates and intervals stay
// strings so drizzle's column mappers produce the same Date values as from PostgreSQL.
const PARSERS = {
  1082: (value: string) => value,
  1182: (value: string) => value,
  1114: (value: string) => value,
  1115: (value: string) => value,
  1184: (value: string) => value,
  1185: (value: string) => value,
  1186: (value: string) => value,
  1187: (value: string) => value,
  1231: (value: string) => value,
};

/**
 * A real drizzle database whose SQL is built synchronously (so subqueries, CTEs and transactions
 * work unchanged) and whose queries run against the request's demo PGlite client when awaited.
 */
export function createDemoDb(resolve: () => Promise<DemoQueryClient>): Db {
  const client = {
    async query(query: string | QueryConfig, params?: unknown[]) {
      const target = await resolve();
      if (typeof query === 'string') {
        return target.query(query, params, { parsers: PARSERS });
      }
      return target.query(query.text, params, { rowMode: query.rowMode, parsers: PARSERS });
    },
  };
  // NodePgSession only needs a `.query(config, params)` client; our adapter above supplies one.
  return drizzle(client as unknown as Pool, { schema }) as unknown as Db;
}
