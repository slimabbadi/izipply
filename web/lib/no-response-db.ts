import { and, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from './db';
import { jobs } from './db/schema';

/**
 * Ends a no-response closure on a job, for the paths where something real arrived without a status
 * change. Kept out of jobs.ts so activities.ts can use it without a circular import (jobs.ts reads
 * the activity file schema).
 */
export async function clearNoResponse(db: Db, ids: string | string[]): Promise<void> {
  const list = typeof ids === 'string' ? [ids] : ids;
  if (!list.length) return;
  await db.update(jobs).set({ noResponseAt: null })
    .where(and(inArray(jobs.id, list), isNotNull(jobs.noResponseAt)));
}
