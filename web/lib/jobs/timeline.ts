import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { compareStatusEvents } from '@shared/types';
import type { Application, Status } from '@shared/types';
import type { Db } from '../db';
import { jobs, statusEvents, supersededStatusEvents } from '../db/schema';
import type { Job } from '../db/schema';
import { dayMoment, dayOf } from '../dates';
import { statusEventOrder } from '../status-event-order';
import { writeJobs } from './internal';
import { appliedEventToMove, placeApplied, placeResponse, sameMoment, type AppliedEvent, type TimedEvent } from './timeline-placement';

/** The statuses a reply brings; their date can be corrected by the owner. */
const RESPONSE_STATUSES: Status[] = ['interviewing', 'offer', 'rejected'];

type SupersedeReason = 'corrected' | 'undone';
type SupersededRow = { status: Status; at: Date; reason: SupersedeReason };

export interface StatusUndo {
  eventId: string;
  /** The status to put back, and the one being taken back. */
  from: Status;
  to: Status;
}

const eventKey = (status: Status, at: Date | number) =>
  `${status}:${typeof at === 'number' ? at : at.getTime()}`;

/**
 * The superseded timestamps for one job, owned by the transaction that reads and writes them.
 * Private fields keep sync callers from reconstructing keys or refreshing a snapshot by hand:
 * every write through a timeline keeps its own view current.
 */
export interface JobTimeline {
  /** The applied date a push may set, keeping a corrected date sent when the push carries a superseded one. */
  resolveAppliedDate(previousAppliedAt: Date | null, pushedAppliedAt: Date | null): Date | null;
  /** Whether the push's newest event for its status is one the server already superseded. */
  isPushedStatusSuperseded(incoming: { status: Status; history: readonly { status: Status; at: number }[] }): boolean;
  /** Adds the events the server does not know yet, skipping superseded moments. */
  mergeHistory(known: readonly { status: Status; at: Date }[], incoming: readonly { status: Status; at: number }[]): Promise<boolean>;
  /** Takes back the exact latest event an undo marker names, when the push goes back to the status before it. */
  takeBackUndone(incoming: Application, previous: Job, known: readonly TimedEvent[]): Promise<boolean>;
  /** Remembers one event an owner action took back. */
  recordUndone(event: { status: Status; at: Date }): Promise<void>;
  /** The latest status change worth offering Undo for, honouring an already spent undo. */
  latestUndo(job: { status: Status }, events: TimedEvent[]): StatusUndo | undefined;
  /** Moves the applied event from one date to another and remembers the old moment. */
  retimeApplied(job: { createdAt: Date }, from: Date | null, to: Date): Promise<boolean>;
  /** Moves a late applied event onto the job's applied date. */
  repairLateApplied(job: { createdAt: Date; appliedAt: Date | null }): Promise<boolean>;
}

class Timeline implements JobTimeline {
  private readonly superseded = new Set<string>();
  private readonly appliedMoments = new Set<number>();
  private readonly appliedDays = new Set<string>();
  private undoneAt: Date | null = null;

  constructor(private readonly db: Db, private readonly jobId: string, rows: SupersededRow[] = []) {
    for (const row of rows) this.applyRow(row);
  }

  private applyRow(row: SupersededRow) {
    this.superseded.add(eventKey(row.status, row.at));
    if (row.status === 'applied') {
      this.appliedMoments.add(row.at.getTime());
      // Only a corrected date blocks the whole day; an undone event blocks that one moment, so the
      // same day can be applied again with its own time.
      if (row.reason === 'corrected') this.appliedDays.add(dayOf(row.at));
    }
    if (row.reason === 'undone' && (!this.undoneAt || row.at > this.undoneAt)) this.undoneAt = row.at;
  }

  async remember(events: readonly { status: Status; at: Date }[], reason: SupersedeReason): Promise<void> {
    // The same old moment can be named by both the job's date and its event; write it once.
    const unique = [...new Map(events.map((event) => [eventKey(event.status, event.at), event])).values()];
    if (!unique.length) return;
    const inserted = await this.db
      .insert(supersededStatusEvents)
      .values(unique.map(({ status, at }) => ({ jobId: this.jobId, status, at, reason })))
      .onConflictDoNothing()
      .returning({ status: supersededStatusEvents.status, at: supersededStatusEvents.at, reason: supersededStatusEvents.reason });
    // Every named moment now has a row, whether this write inserted it or an earlier one did.
    for (const event of unique) {
      this.superseded.add(eventKey(event.status, event.at));
      if (event.status === 'applied') this.appliedMoments.add(event.at.getTime());
    }
    // Reason-specific rules follow the row that is actually stored, so a conflict keeps the earlier reason.
    for (const row of inserted) {
      if (row.status === 'applied' && row.reason === 'corrected') this.appliedDays.add(dayOf(row.at));
      if (row.reason === 'undone' && (!this.undoneAt || row.at > this.undoneAt)) this.undoneAt = row.at;
    }
  }

  resolveAppliedDate(previousAppliedAt: Date | null, pushedAppliedAt: Date | null): Date | null {
    if (!pushedAppliedAt) return pushedAppliedAt;
    if (this.appliedMoments.has(pushedAppliedAt.getTime()) || this.appliedDays.has(dayOf(pushedAppliedAt))) {
      return previousAppliedAt;
    }
    return pushedAppliedAt;
  }

  isPushedStatusSuperseded(incoming: { status: Status; history: readonly { status: Status; at: number }[] }): boolean {
    const pushed = [...incoming.history]
      .filter((event) => event.status === incoming.status)
      .sort((a, b) => compareStatusEvents(b, a))[0];
    return !!pushed && this.superseded.has(eventKey(incoming.status, pushed.at));
  }

  async mergeHistory(
    known: readonly { status: Status; at: Date }[],
    incoming: readonly { status: Status; at: number }[],
  ): Promise<boolean> {
    const seen = new Set(known.map(({ status, at }) => eventKey(status, at)));
    const added: { status: Status; at: Date }[] = [];
    for (const { status, at } of incoming) {
      const key = eventKey(status, at);
      if (seen.has(key) || this.superseded.has(key)) continue;
      seen.add(key);
      added.push({ status, at: new Date(at) });
    }
    if (added.length) {
      await this.db.insert(statusEvents).values(added.map((event) => ({ id: crypto.randomUUID(), jobId: this.jobId, ...event })));
    }
    return added.length > 0;
  }

  async takeBackUndone(incoming: Application, previous: Job, known: readonly TimedEvent[]): Promise<boolean> {
    const marker = incoming.undid;
    if (!marker || previous.deletedAt || previous.purgedAt) return false;
    const target = known.find((event) => event.status === marker.status && event.at.getTime() === marker.at);
    const newest = known.at(-1);
    const before = known.at(-2);
    if (!target || newest?.id !== target.id || before?.status !== incoming.status) return false;
    // An undo newer than this event already spent the latest change; a second undo changes nothing.
    if (this.undoneAt && this.undoneAt.getTime() >= target.at.getTime()) return false;
    await this.db.delete(statusEvents).where(and(eq(statusEvents.id, target.id), eq(statusEvents.jobId, this.jobId)));
    await this.remember([{ status: target.status, at: target.at }], 'undone');
    return true;
  }

  async recordUndone(event: { status: Status; at: Date }): Promise<void> {
    await this.remember([event], 'undone');
  }

  latestUndo(job: { status: Status }, events: TimedEvent[]): StatusUndo | undefined {
    return latestUndoFor(job, events, this.undoneAt);
  }

  async retimeApplied(job: { createdAt: Date }, from: Date | null, to: Date): Promise<boolean> {
    const events = await this.db
      .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents)
      .where(eq(statusEvents.jobId, this.jobId))
      .orderBy(...statusEventOrder('asc'));
    const target = appliedEventToMove(job, events.filter((event) => event.status === 'applied'), from);
    if (!target) {
      // No event to move, but the old job date is still superseded and must not come back.
      if (from) await this.remember([{ status: 'applied', at: from }], 'corrected');
      return false;
    }
    const at = placeApplied(events, target.id, to);
    if (at.getTime() === target.at.getTime()) {
      if (from && from.getTime() !== target.at.getTime()) {
        await this.remember([{ status: 'applied', at: from }], 'corrected');
      }
      return true;
    }
    await this.remember([
      { status: 'applied', at: target.at },
      ...(from ? [{ status: 'applied' as const, at: from }] : []),
    ], 'corrected');
    const moved = await this.db.update(statusEvents).set({ at })
      .where(and(eq(statusEvents.id, target.id), eq(statusEvents.at, target.at)))
      .returning({ id: statusEvents.id });
    return moved.length > 0;
  }

  async repairLateApplied(job: { createdAt: Date; appliedAt: Date | null }): Promise<boolean> {
    const sent = job.appliedAt;
    if (!sent) return false;
    const events = await this.db
      .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
      .from(statusEvents)
      .where(eq(statusEvents.jobId, this.jobId))
      .orderBy(...statusEventOrder('asc'));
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
    return this.retimeApplied(job, target.at, sent);
  }
}

/** Opens the timeline for an existing job with one indexed lookup by job id. */
export async function loadJobTimeline(db: Db, jobId: string): Promise<JobTimeline> {
  const rows = await db
    .select({ status: supersededStatusEvents.status, at: supersededStatusEvents.at, reason: supersededStatusEvents.reason })
    .from(supersededStatusEvents)
    .where(eq(supersededStatusEvents.jobId, jobId));
  return new Timeline(db, jobId, rows);
}

/** The empty timeline of a job this transaction is about to create; it needs no lookup. */
export function newJobTimeline(db: Db, jobId: string): JobTimeline {
  return new Timeline(db, jobId);
}

/** Remembers one event an owner action took back, so a stale sync push cannot add it back. */
export async function recordUndoneEvent(db: Db, jobId: string, event: { status: Status; at: Date }): Promise<void> {
  await new Timeline(db, jobId).recordUndone(event);
}

/**
 * The one change Undo can take back: the newest status event, when it is the job's current status
 * and a different status came before it. A later change becomes the newest event, so undo offers
 * only that one; two applications at the same company (two applied events) have nothing to swap.
 */
export function latestStatusChange(
  job: { status: Status },
  events: TimedEvent[],
): StatusUndo | undefined {
  return latestUndoFor(job, events, null);
}

function latestUndoFor(
  job: { status: Status },
  events: TimedEvent[],
  undoneAt: Date | null,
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
 * Moves the applied event `from` names to a new date, and forgets the old moment so a sync push
 * still carrying it cannot bring it back. Other statuses keep their dates, and a second application
 * stays where it is; without an exact or unambiguous match, only the old job date is forgotten.
 */
export function retimeAppliedEvent(
  db: Db,
  job: { id: string; createdAt: Date },
  from: Date | null,
  to: Date,
): Promise<boolean> {
  return new Timeline(db, job.id).retimeApplied(job, from, to);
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
    const timeline = new Timeline(tx, id);
    await timeline.remember([{ status: 'applied', at: stale.at }], 'corrected');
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
export function repairLateAppliedEvent(
  db: Db,
  job: { id: string; createdAt: Date; appliedAt: Date | null },
): Promise<boolean> {
  return new Timeline(db, job.id).repairLateApplied(job);
}

/**
 * Moves one interview, offer or rejection to the day the owner says it happened. The event keeps
 * its identity and status, and an edit drawn from a date that has since changed is refused rather
 * than overwriting the newer one. A date before the application, after today, or outside the
 * neighbouring events is refused, and the old moment is forgotten so a stale sync push cannot put
 * it back. The job is touched so the extension pulls the history too.
 */
export async function retimeResponseEventIn(
  tx: Db,
  jobId: string,
  eventId: string,
  from: Date,
  to: Date,
  now = new Date(),
): Promise<boolean> {
  const [job] = await tx.select({ id: jobs.id, appliedAt: jobs.appliedAt }).from(jobs)
    .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
  if (!job) return false;
  const day = dayOf(to);
  if (dayOf(dayMoment(day, now)) !== day) return false;
  if (day > dayOf(now)) return false;
  if (job.appliedAt && day < dayOf(job.appliedAt)) return false;
  const events = await tx
    .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at, undated: statusEvents.undated })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, jobId))
    .orderBy(...statusEventOrder('asc'));
  const target = events.find((event) => event.id === eventId
    && RESPONSE_STATUSES.includes(event.status)
    && event.at.getTime() === from.getTime());
  if (!target) return false;
  const at = placeResponse(events, eventId, day, now);
  if (!at) return false;
  const touch = () => tx.update(jobs)
    .set({ updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')` })
    .where(eq(jobs.id, jobId));
  if (at.getTime() === target.at.getTime()) {
    if (!target.undated) return true;
    const cleared = await tx.update(statusEvents)
      .set({ undated: false })
      .where(and(
        eq(statusEvents.id, eventId),
        eq(statusEvents.jobId, jobId),
        eq(statusEvents.at, from),
        inArray(statusEvents.status, RESPONSE_STATUSES),
        eq(statusEvents.undated, true),
      ))
      .returning({ id: statusEvents.id });
    if (!cleared.length) return false;
    await touch();
    return true;
  }
  const timeline = new Timeline(tx, jobId);
  await timeline.remember([{ status: target.status, at: target.at }], 'corrected');
  const moved = await tx.update(statusEvents)
    .set({ at, undated: false })
    .where(and(
      eq(statusEvents.id, eventId),
      eq(statusEvents.jobId, jobId),
      eq(statusEvents.at, from),
      inArray(statusEvents.status, RESPONSE_STATUSES),
    ))
    .returning({ id: statusEvents.id });
  if (!moved.length) return false;
  await touch();
  return true;
}

export function retimeResponseEvent(
  db: Db,
  jobId: string,
  eventId: string,
  from: Date,
  to: Date,
  now = new Date(),
): Promise<boolean> {
  return writeJobs(db, (tx) => retimeResponseEventIn(tx, jobId, eventId, from, to, now));
}
