import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '../db';
import { jobs } from '../db/schema';
import { writeJobs } from './internal';

export interface NoResponseMark {
  id: string;
  /** The moment it was closed, which an undo must match to restore only what it changed. */
  at: number;
}

/** Closes applied jobs that never got an answer. Other statuses, deleted jobs and already closed ones are left alone. */
export function markNoResponses(db: Db, ids: string[], now = new Date()): Promise<NoResponseMark[]> {
  return writeJobs(db, async (tx) => {
    const rows = await tx.update(jobs).set({ noResponseAt: now })
      .where(and(
        inArray(jobs.id, ids),
        isNull(jobs.deletedAt),
        isNull(jobs.purgedAt),
        eq(jobs.status, 'applied'),
        isNull(jobs.noResponseAt),
      ))
      .returning({ id: jobs.id });
    return rows.map((row) => ({ id: row.id, at: now.getTime() }));
  });
}

/** Returns closed jobs to waiting. Returns the ids that actually changed. */
export function reopenNoResponses(db: Db, ids: string[]): Promise<string[]> {
  return writeJobs(db, async (tx) => {
    const rows = await tx.update(jobs).set({ noResponseAt: null })
      .where(and(
        inArray(jobs.id, ids),
        isNull(jobs.deletedAt),
        isNull(jobs.purgedAt),
        eq(jobs.status, 'applied'),
        isNotNull(jobs.noResponseAt),
      ))
      .returning({ id: jobs.id });
    return rows.map((row) => row.id);
  });
}

/**
 * Undoes marking jobs as no response. Only a job still closed at the same moment, still applied and
 * not deleted goes back; a newer status change or real reply is never overwritten.
 */
export function undoNoResponses(db: Db, marks: NoResponseMark[]): Promise<number> {
  return writeJobs(db, async (tx) => {
    let reverted = 0;
    for (const mark of marks) {
      const rows = await tx.update(jobs).set({ noResponseAt: null })
        .where(and(
          eq(jobs.id, mark.id),
          isNull(jobs.deletedAt),
          isNull(jobs.purgedAt),
          eq(jobs.status, 'applied'),
          eq(jobs.noResponseAt, new Date(mark.at)),
        ))
        .returning({ id: jobs.id });
      if (rows.length) reverted++;
    }
    return reverted;
  });
}
