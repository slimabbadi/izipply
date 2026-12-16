import { and, eq, isNull } from 'drizzle-orm';
import type { Status } from '@shared/types';
import { compareStatusEvents, isSent } from '@shared/types';
import type { Db } from '../db';
import { jobs, statusEvents } from '../db/schema';
import { statusEventOrder } from '../status-event-order';
import { CHANNEL, notify } from '../live';
import { newId, writeJobs } from './internal';
import { supersede, supersededEvents } from './timeline';

export async function setStatus(db: Db, id: string, status: Status, at?: Date): Promise<{ eventId: string; updatedAt: Date } | null> {
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select().from(jobs).where(eq(jobs.id, id));
    if (!job || job.deletedAt || job.status === status) return null;
    const now = new Date();
    const updatedAt = new Date(Math.max(now.getTime(), job.updatedAt.getTime() + 1));
    const { event } = await changeStatusEvent(tx, job, status, updatedAt, at ?? now);
    return { eventId: event.id, updatedAt };
  });
}

/** Writes one status change and returns the timeline entry it added. */
export async function changeStatusEvent(db: Db, job: typeof jobs.$inferSelect, status: Status, updatedAt: Date, at = updatedAt) {
  const appliedAt = isSent(status) ? (job.appliedAt ?? at) : null;
  // Any real status change ends a no-response closure, whichever path made it.
  const [changed] = await db.update(jobs).set({ status, appliedAt, noResponseAt: null, updatedAt })
    .where(eq(jobs.id, job.id)).returning();
  const event = { id: newId(), jobId: job.id, status, at };
  await db.insert(statusEvents).values(event);
  return { job: changed, event };
}

/**
 * Applies the status an accepted reply chooses at the email's time, like setStatus. The one
 * difference: a rejection on a job that is already rejected inserts its own rejected event at
 * the email's time and bumps updatedAt so the event syncs, unless the newest event is already
 * that same rejection. Returns the change only when the status moved.
 */
export async function setReplyStatus(
  tx: Db,
  jobId: string,
  status: Status,
  at: Date,
  options: { onlyWhenStatus?: Status } = {},
): Promise<{ eventId: string; updatedAt: Date } | null> {
  const [job] = await tx.select().from(jobs).where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
  if (!job) return null;
  if (options.onlyWhenStatus && job.status !== options.onlyWhenStatus) return null;
  if (job.status !== status) {
    const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
    const { event } = await changeStatusEvent(tx, job, status, updatedAt, at);
    return { eventId: event.id, updatedAt };
  }
  if (status !== 'rejected') return null;
  const [newest] = await tx
    .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, jobId))
    .orderBy(...statusEventOrder('desc'))
    .limit(1);
  if (newest && newest.status === 'rejected' && newest.at.getTime() === at.getTime()) return null;
  const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
  await tx.insert(statusEvents).values({ id: newId(), jobId, status, at });
  await tx.update(jobs).set({ updatedAt }).where(eq(jobs.id, jobId));
  return null;
}

export async function changeStatus(db: Db, job: typeof jobs.$inferSelect, status: Status, updatedAt: Date, at = updatedAt) {
  return (await changeStatusEvent(db, job, status, updatedAt, at)).job;
}

export interface StatusUndo {
  eventId: string;
  /** The status to put back, and the one being taken back. */
  from: Status;
  to: Status;
}

/**
 * The one change Undo can take back: the newest status event, when it is the job's current status
 * and a different status came before it. A later change becomes the newest event, so undo offers
 * only that one; two applications at the same company (two applied events) have nothing to swap.
 */
export function latestStatusChange(
  job: { status: Status },
  events: { id: string; status: Status; at: Date }[],
  undoneAt?: Date | null,
): StatusUndo | undefined {
  const ordered = [...events].sort(compareStatusEvents);
  const latest = ordered.at(-1);
  if (!latest || latest.status !== job.status) return undefined;
  // One undo per change: once an event has been taken back, nothing older is offered.
  if (undoneAt && undoneAt.getTime() >= latest.at.getTime()) return undefined;
  const previous = ordered.at(-2);
  if (!previous || previous.status === latest.status) return undefined;
  return { eventId: latest.id, from: previous.status, to: latest.status };
}

/**
 * Takes back the job's latest status change: the job goes back to the status before it and that
 * timeline entry disappears. Refused when the status has moved on since, so it can only ever
 * reverse the newest change. The old moment is remembered so a device that still carries it cannot
 * bring it back, and the extension sees the reverted status and history on its next pull.
 */
export async function undoStatusChange(db: Db, id: string, expected: Status): Promise<Status | null> {
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select({
      id: jobs.id, status: jobs.status, appliedAt: jobs.appliedAt, updatedAt: jobs.updatedAt,
    }).from(jobs).where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    if (!job) return null;
    const events = await tx.select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents).where(eq(statusEvents.jobId, id)).orderBy(...statusEventOrder('asc'));
    const blocked = await supersededEvents(tx, id);
    const undo = latestStatusChange(job, events, blocked.undoneAt);
    if (!undo || undo.to !== expected) return null;
    const latest = events.at(-1)!;
    const remaining = events.slice(0, -1);
    await supersede(tx, id, [{ status: undo.to, at: latest.at }], 'undone');
    await tx.delete(statusEvents).where(and(eq(statusEvents.id, undo.eventId), eq(statusEvents.jobId, id)));
    const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
    // A job in a sent status always keeps a date sent: the job's own, the newest applied event's,
    // or the newest event left. A no-response closure stays cleared: the change that ended it was real.
    const appliedAt = isSent(undo.from)
      ? (job.appliedAt
        ?? [...remaining].reverse().find((event) => event.status === 'applied')?.at
        ?? remaining.at(-1)?.at
        ?? updatedAt)
      : null;
    await tx.update(jobs)
      .set({ status: undo.from, appliedAt, noResponseAt: null, updatedAt })
      .where(eq(jobs.id, id));
    await notify(tx, CHANNEL.changed);
    return undo.from;
  });
}
