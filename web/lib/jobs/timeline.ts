import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Status } from '@shared/types';
import type { Db } from '../db';
import { jobs, statusEvents, supersededStatusEvents } from '../db/schema';
import { dayMoment, dayOf } from '../dates';
import { writeJobs } from './internal';

/** The statuses a reply brings; their date can be corrected by the owner. */
const RESPONSE_STATUSES: Status[] = ['interviewing', 'offer', 'rejected'];

type TimedEvent = { id: string; status: Status; at: Date };
type AppliedEvent = TimedEvent;

/** A narrow per-job answer to "which timestamps did the server already move away from?". */
export interface BlockedEvents {
  keys: Set<string>;
  /** Exact moments of a superseded date sent. */
  appliedAt: Set<number>;
  /** Days of a superseded date sent, for a device that stores the same day at a different time. */
  appliedDays: Set<string>;
  /** The newest moment an undo took back, so a second undo is refused. */
  undoneAt: Date | null;
}

const eventKey = (status: Status, at: Date | number) =>
  `${status}:${typeof at === 'number' ? at : at.getTime()}`;

/** Reads the timestamps the server moved away from for one job: one indexed lookup by job id. */
export async function supersededEvents(db: Db, jobId: string): Promise<BlockedEvents> {
  const rows = await db
    .select({ status: supersededStatusEvents.status, at: supersededStatusEvents.at, reason: supersededStatusEvents.reason })
    .from(supersededStatusEvents)
    .where(eq(supersededStatusEvents.jobId, jobId));
  const applied = rows.filter((row) => row.status === 'applied');
  // Only a corrected date blocks the whole day; an undone event blocks that one moment, so the
  // same day can be applied again with its own time.
  const corrected = applied.filter((row) => row.reason === 'corrected');
  const undone = rows.filter((row) => row.reason === 'undone');
  return {
    keys: new Set(rows.map((row) => eventKey(row.status, row.at))),
    appliedAt: new Set(applied.map((row) => row.at.getTime())),
    appliedDays: new Set(corrected.map((row) => dayOf(row.at))),
    undoneAt: undone.reduce<Date | null>((newest, row) => (!newest || row.at > newest ? row.at : newest), null),
  };
}

/** Remembers a timestamp the server moved away from, so a stale sync push cannot add it back. */
export async function supersede(
  db: Db,
  jobId: string,
  events: { status: Status; at: Date }[],
  reason: 'corrected' | 'undone' = 'corrected',
): Promise<void> {
  // The same old moment can be named by both the job's date and its event; write it once.
  const unique = [...new Map(events.map((event) => [eventKey(event.status, event.at), event])).values()];
  if (!unique.length) return;
  await db
    .insert(supersededStatusEvents)
    .values(unique.map(({ status, at }) => ({ jobId, status, at, reason })))
    .onConflictDoNothing();
}

export const byTime = (a: TimedEvent, b: TimedEvent) =>
  a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const sameMoment = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 1000;

/**
 * The applied event the job's own date came from: the event exactly at `from`, or the one old add
 * left at the job's creation time while the job kept the date of its first email. Anything else is
 * history the owner or a later import built, and guessing would move the wrong application.
 */
function appliedEventToMove(
  job: { createdAt: Date },
  applied: AppliedEvent[],
  from: Date | null,
): AppliedEvent | undefined {
  const exact = from ? applied.filter((event) => event.at.getTime() === from.getTime()) : [];
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const created = applied.filter((event) => sameMoment(event.at, job.createdAt));
  return created.length === 1 ? created[0] : undefined;
}

/**
 * The moment a corrected response event fits: on the owner's day, between the events around it.
 * A day before the previous event or after the next one is out of order and is refused.
 */
function placeResponse(events: TimedEvent[], targetId: string, day: string, now: Date): Date | undefined {
  const ordered = [...events].sort(byTime);
  const index = ordered.findIndex((event) => event.id === targetId);
  if (index < 0) return undefined;
  const prev = ordered[index - 1];
  const next = ordered[index + 1];
  if (prev && dayOf(prev.at) > day) return undefined;
  if (next && dayOf(next.at) < day) return undefined;
  let at = dayMoment(day, now);
  // Two date-only events on one day would land on the same noon; nudge this one past the earlier.
  if (prev && dayOf(prev.at) === day && at <= prev.at) at = new Date(prev.at.getTime() + 1);
  if (next && dayOf(next.at) === day && at >= next.at) at = new Date(next.at.getTime() - 1);
  if (dayOf(at) !== day) return undefined;
  if (prev && at <= prev.at) return undefined;
  if (next && at >= next.at) return undefined;
  return at;
}

/** Same-day neighbours are respected when the application date moves; other days are the owner's call. */
function placeApplied(events: TimedEvent[], targetId: string, at: Date): Date {
  const ordered = [...events].sort(byTime);
  const index = ordered.findIndex((event) => event.id === targetId);
  if (index < 0) return at;
  const prev = ordered[index - 1];
  const next = ordered[index + 1];
  const day = dayOf(at);
  let placed = at;
  if (prev && dayOf(prev.at) === day && placed <= prev.at) placed = new Date(prev.at.getTime() + 1);
  if (next && dayOf(next.at) === day && placed >= next.at) placed = new Date(next.at.getTime() - 1);
  // A neighbour exactly at midnight leaves no room earlier that day; keep the day the owner chose.
  return dayOf(placed) === day ? placed : at;
}

/**
 * Moves the applied event `from` names to a new date, and forgets the old moment so a sync push
 * still carrying it cannot bring it back. Other statuses keep their dates, and a second application
 * stays where it is; without an exact or unambiguous match, only the old job date is forgotten.
 */
export async function retimeAppliedEvent(
  db: Db,
  job: { id: string; createdAt: Date },
  from: Date | null,
  to: Date,
): Promise<boolean> {
  const events = await db
    .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, job.id))
    .orderBy(asc(statusEvents.at), asc(statusEvents.id));
  const target = appliedEventToMove(job, events.filter((event) => event.status === 'applied'), from);
  if (!target) {
    // No event to move, but the old job date is still superseded and must not come back.
    if (from) await supersede(db, job.id, [{ status: 'applied', at: from }]);
    return false;
  }
  const at = placeApplied(events, target.id, to);
  if (at.getTime() === target.at.getTime()) {
    if (from && from.getTime() !== target.at.getTime()) {
      await supersede(db, job.id, [{ status: 'applied', at: from }]);
    }
    return true;
  }
  await supersede(db, job.id, [
    { status: 'applied', at: target.at },
    ...(from ? [{ status: 'applied' as const, at: from }] : []),
  ]);
  const moved = await db.update(statusEvents).set({ at })
    .where(and(eq(statusEvents.id, target.id), eq(statusEvents.at, target.at)))
    .returning({ id: statusEvents.id });
  return moved.length > 0;
}

/**
 * Puts an application an older add dated with its own run back on the job's own date. The owner
 * asks for this for one job; only that applied event moves, and the job is touched so the extension
 * pulls the corrected history too. A second application's events are left alone.
 */
export async function correctImportedAppliedDate(db: Db, id: string): Promise<boolean> {
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select({ appliedAt: jobs.appliedAt, createdAt: jobs.createdAt }).from(jobs)
      .where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    if (!job?.appliedAt) return false;
    const events = await tx.select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents).where(eq(statusEvents.jobId, id));
    const stale = importedAppliedEvent(job, events);
    if (!stale) return false;
    await supersede(tx, id, [{ status: 'applied', at: stale.at }]);
    await tx.update(statusEvents).set({ at: job.appliedAt }).where(eq(statusEvents.id, stale.id));
    await tx.update(jobs)
      .set({ updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')` })
      .where(eq(jobs.id, id));
    return true;
  });
}

/**
 * The applied status an older add stamped with the day it ran instead of the day the application
 * was sent. It created a job and its first status in one step, so that status carries the job's
 * creation time while the job's own date came from the first email. Exactly one applied event at
 * that moment is the leftover; a second application keeps its own date.
 */
export function importedAppliedEvent(
  job: { appliedAt: Date | null; createdAt: Date },
  events: AppliedEvent[],
): AppliedEvent | undefined {
  const sent = job.appliedAt;
  if (!sent) return undefined;
  const created = events.filter((event) => event.status === 'applied'
    && sameMoment(event.at, job.createdAt) && event.at > sent);
  return created.length === 1 ? created[0] : undefined;
}

/**
 * Moves an applied event that a recording or import stamped after the job's applied date back
 * onto appliedAt. Only a single applied event, or the one stamped at the job's creation moment
 * when there is more than one, is moved; other applications keep their own dates.
 */
export async function repairLateAppliedEvent(
  db: Db,
  job: { id: string; createdAt: Date; appliedAt: Date | null },
): Promise<boolean> {
  const sent = job.appliedAt;
  if (!sent) return false;
  const events = await db
    .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, job.id))
    .orderBy(asc(statusEvents.at), asc(statusEvents.id));
  const applied = events.filter((event) => event.status === 'applied');
  if (!applied.length) return false;
  const late = applied.filter((event) => event.at.getTime() > sent.getTime());
  if (!late.length) return false;
  let target: AppliedEvent | undefined;
  if (applied.length === 1) target = late[0];
  else {
    const created = late.filter((event) => sameMoment(event.at, job.createdAt));
    if (created.length === 1) target = created[0];
  }
  if (!target) return false;
  return retimeAppliedEvent(db, job, target.at, sent);
}

/**
 * Moves one interview, offer or rejection to the day the owner says it happened. The event keeps
 * its identity and status, and an edit drawn from a date that has since changed is refused rather
 * than overwriting the newer one. A date before the application, after today, or outside the
 * neighbouring events is refused, and the old moment is forgotten so a stale sync push cannot put
 * it back. The job is touched so the extension pulls the history too.
 */
export async function retimeResponseEvent(
  db: Db,
  jobId: string,
  eventId: string,
  from: Date,
  to: Date,
  now = new Date(),
): Promise<boolean> {
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select({ id: jobs.id, appliedAt: jobs.appliedAt }).from(jobs)
      .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
    if (!job) return false;
    const day = dayOf(to);
    if (dayOf(dayMoment(day, now)) !== day) return false;
    if (day > dayOf(now)) return false;
    if (job.appliedAt && day < dayOf(job.appliedAt)) return false;
    const events = await tx
      .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents)
      .where(eq(statusEvents.jobId, jobId))
      .orderBy(asc(statusEvents.at), asc(statusEvents.id));
    const target = events.find((event) => event.id === eventId
      && RESPONSE_STATUSES.includes(event.status)
      && event.at.getTime() === from.getTime());
    if (!target) return false;
    const at = placeResponse(events, eventId, day, now);
    if (!at) return false;
    if (at.getTime() === target.at.getTime()) return true;
    await supersede(tx, jobId, [{ status: target.status, at: target.at }]);
    const moved = await tx.update(statusEvents)
      .set({ at })
      .where(and(
        eq(statusEvents.id, eventId),
        eq(statusEvents.jobId, jobId),
        eq(statusEvents.at, from),
        inArray(statusEvents.status, RESPONSE_STATUSES),
      ))
      .returning({ id: statusEvents.id });
    if (!moved.length) return false;
    await tx.update(jobs)
      .set({ updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')` })
      .where(eq(jobs.id, jobId));
    return true;
  });
}
