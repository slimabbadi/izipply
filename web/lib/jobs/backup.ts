import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { STATUSES } from '@shared/types';
import type { Status } from '@shared/types';
import { urlKey } from '@shared/job';
import { activityFile, type ActivityFile } from '../activities';
import type { Db } from '../db';
import { jobAliases, jobActivities, jobPrepNotes, jobReferences, jobs, statusEvents } from '../db/schema';
import { fileTime } from '../file-time';
import { hasJobReference, jobReferenceSchema, type JobReference } from '../job-reference';
import { prepNoteInput } from '../prep';
import { POSTING_TEXT_LIMIT, sanitizePostingText } from '../posting-text';
import { loadDuplicateIndex } from './duplicates';
import { details, jobInput } from './input';
import { newId, writeJobs } from './internal';
import { repairLateAppliedEvent } from './timeline';

const time = fileTime;
/** Postgres takes at most 65,535 bound parameters; 500 rows stay well inside that. */
const INSERT_CHUNK = 500;
/** Response statuses are the only ones that can carry an unknown (undated) event. */
const UNDATABLE_STATUSES: readonly Status[] = ['interviewing', 'offer', 'rejected'];

async function insertInChunks<T>(items: T[], insert: (batch: T[]) => Promise<unknown>) {
  for (let start = 0; start < items.length; start += INSERT_CHUNK) {
    await insert(items.slice(start, start + INSERT_CHUNK));
  }
}

/** One round of preparation as a file carries it. Its saved moment identifies it. */
const prepNoteFile = z.object({
  // The same control-character cleaning as posting text; a hand-edited file cannot store a NUL.
  notes: z.string().default('').transform(sanitizePostingText),
  questions: z.string().default('').transform(sanitizePostingText),
  createdAt: time,
}).superRefine((note, ctx) => {
  // The prep form's own rules, on the cleaned text, so a file stores nothing the form would refuse.
  const checked = prepNoteInput.safeParse(note);
  if (!checked.success) ctx.addIssue({ code: 'custom', message: checked.error.issues[0].message });
});

const backupJob = z.object({
  id: z.string().min(1),
  company: z.string(),
  title: z.string(),
  location: z.string().default(''),
  url: z.string().default(''),
  urlKey: z.string().default(''),
  source: z.string().default(''),
  status: z.enum(STATUSES),
  appliedAt: time.optional(),
  /** Web-only no-response closure; only an applied job can carry one. */
  noResponseAt: time.optional(),
  createdAt: time,
  updatedAt: time,
  notes: z.string().default(''),
  // The same rules as the form, so a backup can't smuggle in an empty tag, NUL or stray spacing.
  // Every field has a default, so older files written before they existed still import.
  salary: jobInput.shape.salary,
  arrangement: jobInput.shape.arrangement,
  tags: jobInput.shape.tags,
  favourite: jobInput.shape.favourite,
  // Pasted in the extension or read from the posting when the job was recorded; absent from older
  // backups, which simply have none. The same cleaning as a sync push, so a hand-edited file
  // cannot put a NUL into Postgres.
  postingText: z.string().max(POSTING_TEXT_LIMIT).transform(sanitizePostingText).optional(),
  ...details,
  history: z.array(z.object({
    status: z.enum(STATUSES),
    at: time,
    // Older files have no flag and stay dated; the flag only means the date is unknown.
    undated: z.boolean().optional(),
  })).default([]),
  // Version 2 files also carry each job's posting text, contacts and schedule.
  reference: jobReferenceSchema.optional(),
  activities: z.array(activityFile).max(500).default([]),
  // Version 3 files also carry each job's interview preparation.
  // No limit on the count: the app sets none, so every export must restore.
  prepNotes: z.array(prepNoteFile).default([]),
}).superRefine((job, ctx) => {
  if (job.noResponseAt !== undefined && job.status !== 'applied') {
    ctx.addIssue({ code: 'custom', message: 'No response only belongs to an applied job.', path: ['noResponseAt'] });
  }
});

export const backupJobs = z.array(backupJob);

type FileDetails = Pick<z.infer<typeof backupJobs>[number], 'postingText' | 'companyMeta' | 'requirements' | 'tasks'>;

/**
 * A backup can name a job this server already tracks, under this id, an alias or a duplicate link.
 * Its posting text and details, schedule and preparation still belong with that live job: the posting text,
 * details and reference fill in only when none is saved, and activities and prep notes are added only when no
 * identical item exists. Nothing the owner already saved is overwritten, and importing the same
 * file twice changes nothing.
 */
async function attachExtras(
  db: Db,
  jobId: string,
  reference: JobReference | undefined,
  activities: ActivityFile[],
  { postingText, companyMeta, requirements, tasks }: FileDetails,
  prepNotes: { notes: string; questions: string; createdAt: Date }[],
): Promise<boolean> {
  const hasMeta = !!companyMeta && Object.keys(companyMeta).length > 0;
  if (!reference && !activities.length && !postingText && !hasMeta && !requirements?.length && !tasks?.length
    && !prepNotes.length) return false;
  const [job] = await db.select({
    id: jobs.id, postingText: jobs.postingText, companyMeta: jobs.companyMeta, requirements: jobs.requirements,
    tasks: jobs.tasks,
  }).from(jobs)
    .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
  if (!job) return false;
  let changed = false;
  const now = new Date();
  const missing = {
    // Null means no posting text was ever saved; an empty string is the owner clearing it.
    ...(postingText && job.postingText === null && { postingText }),
    ...(hasMeta && !Object.keys(job.companyMeta ?? {}).length && { companyMeta }),
    ...(requirements?.length && !job.requirements?.length && { requirements }),
    ...(tasks?.length && !job.tasks?.length && { tasks }),
  };
  if (Object.keys(missing).length) {
    await db.update(jobs).set(missing).where(eq(jobs.id, jobId));
    changed = true;
  }
  // An empty reference in the file is nothing to fill in; storing it would claim the row
  // and block a later, real one, besides leaving a row the panel reads as "nothing saved".
  if (hasJobReference(reference)) {
    const [saved] = await db.select({ jobId: jobReferences.jobId }).from(jobReferences)
      .where(eq(jobReferences.jobId, jobId));
    if (!saved) {
      await db.insert(jobReferences).values({ jobId, ...reference, updatedAt: now });
      changed = true;
    }
  }
  if (activities.length) {
    const existing = await db.select({
      kind: jobActivities.kind, day: jobActivities.day, time: jobActivities.time, notes: jobActivities.notes,
    }).from(jobActivities).where(eq(jobActivities.jobId, jobId));
    const seen = new Set(existing.map((a) => [a.kind, a.day, a.time ?? '', a.notes].join('\n')));
    const fresh = activities.flatMap((a) => {
      const key = [a.kind, a.day, a.time ?? '', a.notes].join('\n');
      if (seen.has(key)) return [];
      seen.add(key);
      // An open item arrives as null (or with the field left out) and stays open: null stays null.
      return [{
        jobId, kind: a.kind, day: a.day, time: a.time, notes: a.notes,
        completedAt: a.completedAt != null ? new Date(a.completedAt) : null,
        createdAt: now, updatedAt: now,
      }];
    });
    if (fresh.length) {
      await db.insert(jobActivities).values(fresh);
      changed = true;
    }
  }
  if (prepNotes.length) {
    const existing = await db.select({
      notes: jobPrepNotes.notes, questions: jobPrepNotes.questions, createdAt: jobPrepNotes.createdAt,
    }).from(jobPrepNotes).where(eq(jobPrepNotes.jobId, jobId));
    const seen = new Set(existing.map((note) => JSON.stringify([note.notes, note.questions, note.createdAt.getTime()])));
    const fresh = prepNotes.flatMap((note) => {
      const key = JSON.stringify([note.notes, note.questions, note.createdAt.getTime()]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ jobId, notes: note.notes, questions: note.questions, createdAt: note.createdAt, updatedAt: now }];
    });
    if (fresh.length) {
      await db.insert(jobPrepNotes).values(fresh);
      changed = true;
    }
  }
  return changed;
}

/** Adds jobs from a backup. Jobs already here are left alone, so importing twice is safe. */
export function importJobs(
  db: Db,
  backup: z.infer<typeof backupJobs>,
): Promise<{ added: number; skipped: number; filled: number }> {
  return writeJobs(db, (tx) => importJobsIn(tx, backup));
}

/** The import body, for callers that already hold the writeJobs transaction. */
export async function importJobsIn(
  tx: Db,
  backup: z.infer<typeof backupJobs>,
): Promise<{ added: number; skipped: number; filled: number }> {
  if (!backup.length) return { added: 0, skipped: 0, filled: 0 };
  const ids = [...new Set(backup.map((job) => job.id))];
  // Read each lookup once under the lock instead of scanning the whole live board for every row.
  const duplicates = await loadDuplicateIndex(tx);
  const existingIds = new Set(
    (await tx.select({ id: jobs.id }).from(jobs).where(inArray(jobs.id, ids))).map((row) => row.id),
  );
  const aliases = new Map(
    (await tx.select({ id: jobAliases.id, jobId: jobAliases.jobId }).from(jobAliases).where(inArray(jobAliases.id, ids)))
      .map((row) => [row.id, row.jobId]),
  );
  let added = 0;
  let filled = 0;
  const pendingEvents: (typeof statusEvents.$inferInsert)[] = [];
  const pendingReferences: (typeof jobReferences.$inferInsert)[] = [];
  const pendingActivities: (typeof jobActivities.$inferInsert)[] = [];
  const pendingPrepNotes: (typeof jobPrepNotes.$inferInsert)[] = [];
  const lateApplied: { id: string; createdAt: Date; appliedAt: Date }[] = [];

  const flush = async () => {
    await insertInChunks(pendingEvents, (batch) => tx.insert(statusEvents).values(batch));
    await insertInChunks(pendingReferences, (batch) => tx.insert(jobReferences).values(batch));
    await insertInChunks(pendingActivities, (batch) => tx.insert(jobActivities).values(batch));
    await insertInChunks(pendingPrepNotes, (batch) => tx.insert(jobPrepNotes).values(batch));
    pendingEvents.length = 0;
    pendingReferences.length = 0;
    pendingActivities.length = 0;
    pendingPrepNotes.length = 0;
  };
  const flushBeforeAttach = async () => {
    if (pendingEvents.length || pendingReferences.length || pendingActivities.length || pendingPrepNotes.length) {
      await flush();
    }
  };

  for (const { history, appliedAt, reference, activities, prepNotes, ...job } of backup) {
    const safeUrl = /^https?:\/\//i.test(job.url) ? job.url : '';
    const key = safeUrl ? urlKey(safeUrl) : '';
    const knownId = aliases.get(job.id) ?? job.id;
    if (knownId !== job.id) {
      await flushBeforeAttach();
      if (await attachExtras(tx, knownId, reference, activities, job, prepNotes)) filled++;
      continue;
    }
    if (existingIds.has(job.id)) {
      await flushBeforeAttach();
      if (await attachExtras(tx, job.id, reference, activities, job, prepNotes)) filled++;
      continue;
    }
    const twin = duplicates.find(key, job.company, job.title);
    if (twin) {
      await tx.insert(jobAliases).values({ id: job.id, jobId: twin.id });
      aliases.set(job.id, twin.id);
      await flushBeforeAttach();
      if (await attachExtras(tx, twin.id, reference, activities, job, prepNotes)) filled++;
      continue;
    }
    const inserted = await tx
      .insert(jobs)
      .values({ ...job, url: safeUrl, urlKey: key, appliedAt: appliedAt ?? null })
      .onConflictDoNothing()
      .returning({ id: jobs.id });
    if (!inserted.length) continue;
    added++;
    existingIds.add(job.id);
    duplicates.add({ id: job.id, urlKey: key, company: job.company, title: job.title, updatedAt: job.updatedAt });
    if (history.length) {
      pendingEvents.push(...history.map((h) => ({
        id: newId(), jobId: job.id, status: h.status, at: h.at,
        undated: h.undated === true && UNDATABLE_STATUSES.includes(h.status),
      })));
      if (appliedAt && history.some((h) => h.status === 'applied' && h.at.getTime() > appliedAt.getTime())) {
        lateApplied.push({ id: job.id, createdAt: job.createdAt, appliedAt });
      }
    }
    if (hasJobReference(reference)) {
      pendingReferences.push({ jobId: job.id, ...reference, updatedAt: new Date() });
    }
    if (activities.length) {
      const now = new Date();
      pendingActivities.push(...activities.map((a) => ({
        jobId: job.id, kind: a.kind, day: a.day, time: a.time, notes: a.notes,
        completedAt: a.completedAt != null ? new Date(a.completedAt) : null,
        createdAt: now, updatedAt: now,
      })));
    }
    if (prepNotes.length) {
      pendingPrepNotes.push(...prepNotes.map((note) => ({
        jobId: job.id, notes: note.notes, questions: note.questions,
        createdAt: note.createdAt, updatedAt: note.createdAt,
      })));
    }
  }
  await flush();
  for (const job of lateApplied) await repairLateAppliedEvent(tx, job);
  return { added, skipped: backup.length - added, filled };
}
