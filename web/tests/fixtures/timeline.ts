import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import type { Db } from '@/lib/db';
import { dayOf } from '@/lib/dates';
import { jobs, statusEvents } from '@/lib/db/schema';

/**
 * Checks the status timeline invariant: the earliest applied event belongs to the job's applied
 * day, so it never lies after appliedAt by more than that same day. Later applied events are
 * later applications. Jobs without an applied date or an applied event are left out.
 */
export async function statusTimelineMismatches(db: Db) {
  const rows = await db.select({ id: jobs.id, appliedAt: jobs.appliedAt }).from(jobs);
  const mismatches = [];
  for (const job of rows) {
    if (!job.appliedAt) continue;
    const events = (await db
      .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents)
      .where(eq(statusEvents.jobId, job.id)))
      .filter((event) => event.status === 'applied')
      .sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!events.length) continue;
    const first = events[0]!;
    if (dayOf(first.at) > dayOf(job.appliedAt)) {
      mismatches.push({ jobId: job.id, appliedAt: job.appliedAt, eventAt: first.at });
    }
  }
  return mismatches;
}

export async function expectStatusTimelineInvariant(db: Db) {
  expect(await statusTimelineMismatches(db)).toEqual([]);
}
