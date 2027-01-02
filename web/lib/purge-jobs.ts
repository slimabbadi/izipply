import { and, desc, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { Db } from './db';
import {
  emails, gmailMessages, interviewInvitationDecisions, interviewInvitations, jobActivities, jobAliases, jobPrepNotes,
  jobReferences, jobViews, jobs, mcpProposals, prolifeRecords, statusEvents, supersededStatusEvents,
} from './db/schema';
import { daysBefore } from './dates';
import { writeJobs } from './jobs';
import { CHANNEL, notify } from './live';
import { logInfo } from './telemetry';
import { deleteAdditionsOf } from './mcp/proposals';
import { TRASH_DAYS } from './trash';

/**
 * Trash, and the one way a deleted job's content is erased: Delete forever, Empty Trash and the 90-day
 * erase all end here. The `jobs` row is never removed. It stays as a tombstone, so a device, a queued
 * push or an old backup lands on it instead of bringing the job back.
 */

/** What erasing writes over each `jobs` column that holds content. */
export const ERASED_COLUMNS = {
  company: '',
  title: '',
  location: '',
  url: '',
  urlKey: '',
  source: '',
  status: 'saved' as const,
  notes: '',
  salary: '',
  arrangement: null,
  tags: [],
  favourite: false,
  postingText: null,
  companyMeta: null,
  requirements: null,
  tasks: null,
  appliedAt: null,
  noResponseAt: null,
  // When the owner saved the job is theirs too, and the column can't be empty.
  createdAt: sql`${jobs.deletedAt}`,
} satisfies Partial<Record<keyof typeof jobs.$inferInsert, unknown>>;

/** What a tombstone keeps: what sync, import and Trash read to know the job is gone. */
export const TOMBSTONE_COLUMNS = ['id', 'updatedAt', 'deletedAt', 'trashedAt', 'purgedAt', 'revision'] as const;

/** Tables whose rows go with their job. Filed emails go too, separately: the Gmail cache keeps their ids. */
export const ERASED_CHILDREN = [
  statusEvents, supersededStatusEvents, jobActivities, jobReferences, jobPrepNotes, mcpProposals,
  interviewInvitationDecisions, jobViews,
] as const;

/**
 * Aliases are ids only. They keep a stale device or an old backup landing on the tombstone. A ProLife record
 * keeps its opaque key for the same reason, and loses its evidence digest.
 */
export const KEPT_CHILDREN = [jobAliases, prolifeRecords] as const;

/** Jobs erased per transaction by the 90-day erase. */
export const PURGE_BATCH = 100;

/**
 * Keeps each erased email's id in the Gmail cache, with nothing from the message. The sync queues an id
 * it is told about only once, so the message is not downloaded and suggested again. The row goes after a
 * year with the rest of the cache, when Gmail is no longer searched that far back.
 */
async function keepIdsOnly(tx: Db, mail: { id: string; receivedAt: Date }[], now: Date): Promise<void> {
  const done = { fetchedAt: now, judgedAt: now, erasedAt: now };
  await tx.insert(gmailMessages)
    .values(mail.map((email) => ({ ...email, ...done })))
    .onConflictDoUpdate({
      target: gmailMessages.id,
      set: { from: '', subject: '', text: '', invited: false, receivedAt: sql`excluded.received_at`, ...done },
    });
}

/** Only a job that is deleted and not yet erased is touched, so running it again changes nothing. */
async function erase(tx: Db, ids: string[], now: Date): Promise<number> {
  const rows = await tx.select({ id: jobs.id, company: jobs.company, title: jobs.title, urlKey: jobs.urlKey })
    .from(jobs)
    .where(and(inArray(jobs.id, ids), isNotNull(jobs.deletedAt), isNull(jobs.purgedAt)))
    .for('update');
  if (!rows.length) return 0;
  const erased = rows.map((row) => row.id);
  // Lock order, as writeJobs (jobs.ts) documents it: the job above, then the downloaded mail, then emails.
  // Holding the job rows keeps a new email from being filed under them, so the list can't grow before the delete.
  const mail = await tx.select({ id: emails.id, receivedAt: emails.receivedAt }).from(emails)
    .where(inArray(emails.jobId, erased));
  if (mail.length) await keepIdsOnly(tx, mail, now);
  await tx.delete(emails).where(inArray(emails.jobId, erased));
  // Invitation facts hang off the downloaded mail (which keeps erased ids); decisions go with the job below.
  if (mail.length) await tx.delete(interviewInvitations).where(inArray(interviewInvitations.messageId, mail.map((row) => row.id)));
  await deleteAdditionsOf(tx, rows);
  for (const table of ERASED_CHILDREN) await tx.delete(table).where(inArray(table.jobId, erased));
  await tx.update(prolifeRecords).set({ evidence: '' }).where(inArray(prolifeRecords.jobId, erased));
  await tx.update(jobs).set({ ...ERASED_COLUMNS, purgedAt: now }).where(inArray(jobs.id, erased));
  await notify(tx, CHANNEL.changed);
  return erased.length;
}

/** Delete forever and Empty Trash. Returns how many jobs this call erased. */
export function purgeJobs(db: Db, ids: string[], now = new Date()): Promise<number> {
  return writeJobs(db, (tx) => erase(tx, ids, now));
}

/** The worker's erase: logs how many jobs it erased, when there were any. */
export async function purgeDueJobs(db: Db, now = new Date()): Promise<number> {
  const erased = await purgeExpiredJobs(db, now);
  if (erased > 0) logInfo('worker.purged', { service: 'worker', erased });
  return erased;
}

/**
 * Erases every job that has been in Trash for 90 days, counted on `trashedAt` alone (never `deletedAt`, which
 * a device can influence and which predates the clock for jobs deleted before it existed), a batch per transaction.
 */
export async function purgeExpiredJobs(db: Db, now = new Date()): Promise<number> {
  const cutoff = daysBefore(now, TRASH_DAYS);
  let total = 0;
  for (;;) {
    const erased = await writeJobs(db, async (tx) => {
      const due = await tx.select({ id: jobs.id }).from(jobs)
        .where(and(lte(jobs.trashedAt, cutoff), isNull(jobs.purgedAt)))
        .limit(PURGE_BATCH);
      return due.length ? erase(tx, due.map((job) => job.id), now) : 0;
    });
    total += erased;
    if (erased < PURGE_BATCH) return total;
  }
}

/** A job with a name or link. A sync tombstone for an id the server never saw is only a marker. */
const trashed = and(
  isNotNull(jobs.deletedAt),
  isNull(jobs.purgedAt),
  or(ne(jobs.company, ''), ne(jobs.title, ''), ne(jobs.url, '')),
);

/** What Trash shows, newest first, with the days each job has left on the same `trashedAt` clock, rounded up. */
export function listTrash(db: Db, now = new Date()) {
  return db.select({
    id: jobs.id,
    company: jobs.company,
    title: jobs.title,
    status: jobs.status,
    deletedAt: jobs.deletedAt,
    daysLeft: sql`greatest(0, ceil(
      (extract(epoch from ${jobs.trashedAt}) - extract(epoch from ${now.toISOString()}::timestamptz)) / 86400
      + ${TRASH_DAYS}))`.mapWith(Number),
  }).from(jobs).where(trashed).orderBy(desc(jobs.deletedAt), jobs.id);
}

export function trashCount(db: Db): Promise<number> {
  return db.$count(jobs, trashed);
}
