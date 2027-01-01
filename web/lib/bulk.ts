import { and, asc, eq, inArray, isNull, isNotNull, ne } from 'drizzle-orm';
import type { Status } from '@shared/types';
import { norm } from '@shared/text';
import type { Db } from './db';
import { emails, jobs, statusEvents } from './db/schema';
import type { EmailOutcome } from './email-kinds';
import { addFoundJob, fileReply } from './emails';
import {
  changeStatusEvent, markDeleted, markNoResponses, reopenNoResponses, seeMail, undoNoResponses, writeJobs,
} from './jobs';
import type { NoResponseMark } from './jobs';
import { loadDuplicateIndex } from './jobs/duplicates';
import { namesAgree } from './mail-match';
import { recordUndoneEvent } from './jobs/timeline';
import { CHANNEL, notify } from './live';

/**
 * Bulk versions of the single-job and single-email actions. Each runs in one transaction, through
 * the same functions the single actions use, so job revisions and sync behave the same. Rows whose
 * state changed since the page was drawn are skipped, never overwritten. Every result carries what
 * an undo needs.
 */

/** The most ids or groups one request may carry. */
export const MAX_BULK = 500;

const bump = (job: { updatedAt: Date }, now = new Date()) => new Date(Math.max(now.getTime(), job.updatedAt.getTime() + 1));

export interface MovedJob {
  id: string;
  from: Status;
  to: Status;
  /** The date sent before the move, so undoing a move back to an unsent status keeps it. */
  appliedAt: number | null;
  /** The timeline entry the move added, and when the job was last changed just after it. */
  eventId: string;
  updatedAt: number;
}

/** Closes applied jobs as no response; other statuses, deleted and already closed jobs are skipped. */
export async function markJobsNoResponse(db: Db, ids: string[], now = new Date()): Promise<{ changed: NoResponseMark[] }> {
  return { changed: await markNoResponses(db, ids, now) };
}

/** Reopens jobs closed as no response. Returns the ids that changed. */
export async function reopenJobsNoResponse(db: Db, ids: string[]): Promise<{ reopened: string[] }> {
  return { reopened: await reopenNoResponses(db, ids) };
}

/** Undoes marking jobs as no response, only where the job is still closed at the same moment. */
export async function undoJobsNoResponse(db: Db, marks: NoResponseMark[]): Promise<{ reverted: number }> {
  return { reverted: await undoNoResponses(db, marks) };
}

/** Moves jobs to one status. Jobs already there, or deleted since, are left alone. */
export function moveJobs(db: Db, ids: string[], to: Status, undated = false): Promise<{ moved: MovedJob[] }> {
  return writeJobs(db, async (tx) => {
    const rows = await tx.select().from(jobs).where(and(inArray(jobs.id, ids), isNull(jobs.deletedAt)));
    const moved: MovedJob[] = [];
    for (const job of rows) {
      if (job.status === to) continue;
      const now = new Date();
      const { job: changed, event } = await changeStatusEvent(tx, job, to, bump(job, now), now, undated);
      moved.push({
        id: job.id, from: job.status, to, appliedAt: job.appliedAt?.getTime() ?? null,
        eventId: event.id, updatedAt: changed.updatedAt.getTime(),
      });
    }
    if (moved.length) await notify(tx, CHANNEL.changed);
    return { moved };
  });
}

/**
 * Takes the move back only while its timeline entry is still there and the job has not changed
 * since. `chained` continues an undo of several changes on one job accepted together.
 */
async function revertMove(tx: Db, move: MovedJob, chained = false): Promise<boolean> {
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, move.id));
  // Someone moved it again since: leave that newer choice alone.
  if (!job || job.deletedAt || job.status !== move.to) return false;
  if (!chained && job.updatedAt.getTime() !== move.updatedAt) return false;
  const [event] = await tx.select({ status: statusEvents.status, at: statusEvents.at })
    .from(statusEvents)
    .where(and(eq(statusEvents.id, move.eventId), eq(statusEvents.jobId, move.id)));
  if (!event || event.status !== move.to) return false;
  const removed = await tx.delete(statusEvents)
    .where(and(eq(statusEvents.id, move.eventId), eq(statusEvents.jobId, move.id)))
    .returning({ id: statusEvents.id });
  if (!removed.length) return false;
  // A device that has not pulled the undo still carries this moment and must not bring it back.
  await recordUndoneEvent(tx, move.id, { status: move.to, at: event.at });
  await tx.update(jobs)
    // A no-response closure belongs to the status being undone, so it goes with it.
    .set({
      status: move.from, appliedAt: move.appliedAt === null ? null : new Date(move.appliedAt),
      noResponseAt: null, updatedAt: bump(job),
    })
    .where(eq(jobs.id, move.id));
  return true;
}

/** Puts moved jobs back, unless one has changed again since. Returns how many went back. */
export function revertMoves(db: Db, moves: MovedJob[]): Promise<{ reverted: number }> {
  return writeJobs(db, async (tx) => {
    let reverted = 0;
    for (const move of moves) if (await revertMove(tx, move)) reverted++;
    if (reverted) await notify(tx, CHANNEL.changed);
    return { reverted };
  });
}

/** Deletes jobs the way deleteJob does, leaving a marker so a sync can't bring them back. */
export function deleteJobs(db: Db, ids: string[]): Promise<{ deleted: string[] }> {
  return writeJobs(db, async (tx) => {
    const rows = await tx.select().from(jobs).where(and(inArray(jobs.id, ids), isNull(jobs.deletedAt)));
    for (const job of rows) await markDeleted(tx, job.id, bump(job));
    if (rows.length) await notify(tx, CHANNEL.changed);
    return { deleted: rows.map((job) => job.id) };
  });
}

/**
 * Brings deleted jobs back with a newer update time, so a sync restores them in the extension too.
 * A job whose posting or company and role were added again since stays deleted.
 */
export function restoreJobs(db: Db, ids: string[]): Promise<{ restored: string[] }> {
  return writeJobs(db, async (tx) => {
    const rows = await tx.select().from(jobs).where(inArray(jobs.id, ids));
    const restorable = rows.filter((job) => job.deletedAt && !job.purgedAt);
    if (!restorable.length) return { restored: [] };
    const duplicates = await loadDuplicateIndex(tx);
    const restored: string[] = [];
    for (const job of restorable) {
      // An erased job has nothing left to bring back.
      if (duplicates.find(job.urlKey, job.company, job.title)) continue;
      const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
      await tx.update(jobs).set({ deletedAt: null, trashedAt: null, updatedAt }).where(eq(jobs.id, job.id));
      duplicates.add({ id: job.id, urlKey: job.urlKey, company: job.company, title: job.title, updatedAt });
      restored.push(job.id);
    }
    if (restored.length) await notify(tx, CHANNEL.changed);
    return { restored };
  });
}

export interface ReplyDecision {
  emailId: string;
  jobId: string;
  /** The status the owner chose for the job. Null files the email and keeps the status. */
  status: Status | null;
}

export interface AcceptedReply {
  emailId: string;
  jobId: string;
  /** The job the email pointed at before it was filed. */
  previousJobId: string | null;
  /** The status this reply set. Null when it left the job's status alone. */
  moved: MovedJob | null;
}

/**
 * Files replies under the jobs the owner chose, and applies the statuses they chose. Replies
 * already decided elsewhere, and jobs deleted since, are skipped. Oldest first, so the newest
 * reply decides where a job ends up.
 */
export function acceptReplies(db: Db, decisions: ReplyDecision[]): Promise<{ accepted: AcceptedReply[]; skipped: number }> {
  return writeJobs(db, async (tx) => {
    const byEmail = new Map(decisions.map((d) => [d.emailId, d]));
    const waiting = await tx
      .select({ id: emails.id, jobId: emails.jobId })
      .from(emails)
      .where(and(inArray(emails.id, [...byEmail.keys()]), eq(emails.state, 'pending')))
      .orderBy(asc(emails.receivedAt), asc(emails.id));
    const accepted: AcceptedReply[] = [];
    for (const email of waiting) {
      const { jobId, status } = byEmail.get(email.id)!;
      const [job] = await tx.select({ status: jobs.status, appliedAt: jobs.appliedAt }).from(jobs)
        .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
      if (!job) continue;
      const changes = !!status && status !== job.status;
      const { filed, change } = await fileReply(tx, email.id, jobId, status);
      if (!filed) continue;
      accepted.push({
        emailId: email.id,
        jobId,
        previousJobId: email.jobId,
        moved: changes && change
          ? {
            id: jobId, from: job.status, to: status!, appliedAt: job.appliedAt?.getTime() ?? null,
            eventId: change.eventId, updatedAt: change.updatedAt.getTime(),
          }
          : null,
      });
    }
    // Once per job with all of its replies, so none of them counts against another.
    for (const [jobId, filed] of Map.groupBy(accepted, (reply) => reply.jobId)) {
      await seeMail(tx, jobId, filed.map((reply) => reply.emailId));
    }
    if (accepted.length) await notify(tx, CHANNEL.changed);
    return { accepted, skipped: decisions.length - accepted.length };
  });
}

/** Sends accepted replies back to Answers to confirm, and undoes the status each one set. */
export function undoAcceptedReplies(db: Db, items: AcceptedReply[]): Promise<{ restored: number }> {
  return writeJobs(db, async (tx) => {
    let restored = 0;
    const revertedJobs = new Set<string>();
    // Last accepted, first undone: a job that moved twice goes back through both steps.
    for (const item of [...items].reverse()) {
      // The job it came from may have been erased since: nothing is linked to an erased job again.
      const erased = !!item.previousJobId
        && (await tx.$count(jobs, and(eq(jobs.id, item.previousJobId), isNotNull(jobs.purgedAt)))) > 0;
      const back = await tx
        .update(emails)
        .set({ state: 'pending', jobId: erased ? null : item.previousJobId })
        .where(and(eq(emails.id, item.emailId), eq(emails.state, 'accepted'), eq(emails.jobId, item.jobId)))
        .returning({ id: emails.id });
      if (!back.length) continue;
      restored++;
      if (item.moved && await revertMove(tx, item.moved, revertedJobs.has(item.jobId))) {
        revertedJobs.add(item.jobId);
      }
    }
    if (restored) await notify(tx, CHANNEL.changed);
    return { restored };
  });
}

/** Where an email waits for the owner: as a reply to check, or as a found application. */
export type Waiting = 'pending' | 'found';

/** Sets emails aside. Only emails still in the given state are touched. Returns the ones that were. */
export function ignoreEmails(db: Db, ids: string[], from: Waiting): Promise<{ ignored: string[] }> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(emails)
      .set({ state: 'ignored' })
      .where(and(inArray(emails.id, ids), eq(emails.state, from)))
      .returning({ id: emails.id });
    if (rows.length) await notify(tx, CHANNEL.changed);
    return { ignored: rows.map((row) => row.id) };
  });
}

/**
 * Wakes ignored emails that are still ignored. The single guard every restore path shares, so an
 * email can never be restored twice and every count comes from what the write returned.
 */
function wakeIgnored(tx: Db, ids: string[], to: Waiting) {
  return tx
    .update(emails)
    .set({ state: to })
    .where(and(inArray(emails.id, ids), eq(emails.state, 'ignored')))
    .returning({ id: emails.id, company: emails.company, role: emails.role, kind: emails.kind, receivedAt: emails.receivedAt });
}

/** Undoes ignoreEmails. Only emails still ignored are touched. */
export async function restoreIgnored(db: Db, ids: string[], to: Waiting): Promise<{ restored: number }> {
  return db.transaction(async (tx) => {
    const rows = await wakeIgnored(tx, ids, to);
    if (rows.length) await notify(tx, CHANNEL.changed);
    return { restored: rows.length };
  });
}

/**
 * Brings applications ignored from Found in your email back. Each row only wakes while it is still
 * ignored, so running this twice restores nothing twice. A company and role already on the board
 * files the email under that job and moves its stage forward, instead of creating a second
 * application; otherwise the email waits in Found again.
 */
export function restoreIgnoredFound(db: Db, ids: string[]): Promise<{ restored: number; filed: number; advanced: number }> {
  return writeJobs(db, async (tx) => {
    const eligible = await tx.select({ id: emails.id }).from(emails).where(and(
      inArray(emails.id, ids),
      eq(emails.state, 'ignored'),
      ne(emails.company, ''),
      ne(emails.kind, 'unsorted'),
    ));
    if (!eligible.length) return { restored: 0, filed: 0, advanced: 0 };
    const rows = await wakeIgnored(tx, eligible.map((row) => row.id), 'found');
    const live = await tx.select({ id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status })
      .from(jobs).where(isNull(jobs.deletedAt));
    const matched = new Map<string, { job: (typeof live)[number]; ids: string[] }>();
    for (const row of rows) {
      const role = norm(row.role);
      // The same narrow match adding a job uses: company and role together, nothing wider.
      const job = norm(row.company) && role
        ? live.find((candidate) => namesAgree(candidate.company, row.company) && norm(candidate.title) === role)
        : undefined;
      if (!job) continue;
      const group = matched.get(job.id);
      if (group) group.ids.push(row.id);
      else matched.set(job.id, { job, ids: [row.id] });
    }
    let filed = 0;
    let advanced = 0;
    for (const { job, ids: matchedIds } of matched.values()) {
      const placed = await addFoundJob(tx, matchedIds, job.company, job.title);
      if (!placed) continue;
      filed += matchedIds.length;
      const [after] = await tx.select({ status: jobs.status }).from(jobs).where(eq(jobs.id, placed.id));
      if (after && after.status !== job.status) advanced++;
    }
    await notify(tx, CHANNEL.changed);
    return { restored: rows.length, filed, advanced };
  });
}

export interface FoundGroup {
  ids: string[];
  company: string;
  role: string;
  statusOverride?: EmailOutcome;
}

export interface AddedFound {
  /** The emails that were filed under the job. */
  ids: string[];
  jobId: string;
  /** False when the job was already on the board, so undoing must not delete it. */
  created: boolean;
}

/** Adds found applications to the board, one job per group. Groups already handled are skipped. */
export function addFoundGroups(db: Db, groups: FoundGroup[]): Promise<{ added: AddedFound[]; skipped: number }> {
  return writeJobs(db, async (tx) => {
    const added: AddedFound[] = [];
    for (const group of groups) {
      const live = await tx
        .select({ id: emails.id })
        .from(emails)
        .where(and(inArray(emails.id, group.ids), eq(emails.state, 'found')));
      const ids = live.map((row) => row.id);
      const job = ids.length ? await addFoundJob(tx, ids, group.company, group.role, false, group.statusOverride) : null;
      if (job) added.push({ ids, jobId: job.id, created: job.created });
    }
    if (added.length) await notify(tx, CHANNEL.changed);
    return { added, skipped: groups.length - added.length };
  });
}

/** Takes found applications off the board again. A job this added is deleted, unless a reply was filed under it since. */
export function undoAddedFound(db: Db, items: AddedFound[]): Promise<{ restored: number }> {
  return writeJobs(db, async (tx) => {
    let restored = 0;
    for (const item of items) {
      const back = await tx
        .update(emails)
        .set({ state: 'found', jobId: null })
        .where(and(inArray(emails.id, item.ids), eq(emails.state, 'accepted'), eq(emails.jobId, item.jobId)))
        .returning({ id: emails.id });
      if (!back.length) continue;
      restored++;
      if (!item.created) continue;
      const others = await tx.$count(emails, and(eq(emails.jobId, item.jobId), eq(emails.state, 'accepted')));
      const [job] = await tx.select().from(jobs).where(and(eq(jobs.id, item.jobId), isNull(jobs.deletedAt)));
      if (job && !others) await markDeleted(tx, job.id, bump(job));
    }
    if (restored) await notify(tx, CHANNEL.changed);
    return { restored };
  });
}
