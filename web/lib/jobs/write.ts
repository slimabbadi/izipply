import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Status } from '@shared/types';
import { isSent } from '@shared/types';
import type { PostingDetails } from '@shared/types';
import { urlKey } from '@shared/job';
import { withCleanDetails } from '@shared/job-details';
import type { Db } from '../db';
import { jobs, statusEvents } from '../db/schema';
import { dayOf } from '../dates';
import { findDuplicate } from './duplicates';
import { newId, writeJobs } from './internal';
import { newFieldsOf, type JobInput } from './input';
import { retimeAppliedEvent } from './timeline';

/**
 * Saves what the job page changed. `seen` is what the page showed for the same keys: an edit drawn
 * from details that have since changed (a sync push, another tab) is refused instead of overwriting
 * them. The job is touched, so the extension pulls the change.
 */
export function updateJobDetails(
  db: Db,
  id: string,
  change: PostingDetails,
  seen: PostingDetails,
): Promise<'saved' | 'gone' | 'stale'> {
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select({ companyMeta: jobs.companyMeta, requirements: jobs.requirements, tasks: jobs.tasks })
      .from(jobs).where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    if (!job) return 'gone';
    const keys = Object.keys(change) as (keyof PostingDetails)[];
    if (!keys.length) return 'saved';
    // Cleaned on both sides, which also puts jsonb's reordered company keys back in one order.
    const current = withCleanDetails({
      companyMeta: job.companyMeta ?? {}, requirements: job.requirements ?? [], tasks: job.tasks ?? [],
    });
    if (keys.some((key) => JSON.stringify(current[key]) !== JSON.stringify(seen[key]))) return 'stale';
    await tx.update(jobs)
      .set({ ...change, updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')` })
      .where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    return 'saved';
  });
}

/**
 * Adds a job. The date sent is an exact instant: a date-only field is turned into its day at the
 * input boundary (the form and MCP both use `dayMoment`), and every stored value is read back with
 * `dayOf`. Returns the id of a job already tracked under this link or company and role, if there is one.
 * `allowDuplicate` keeps a second application at the same company and role on purpose, once the
 * owner has seen the similar job; the same posting link is still never tracked twice.
 */
export function addJob(
  db: Db,
  input: JobInput,
  status: Status,
  now = new Date(),
  allowDuplicate = false,
): Promise<{ id: string; existed: boolean }> {
  const key = input.url ? urlKey(input.url) : '';
  return writeJobs(db, async (tx) => {
    const twin = allowDuplicate
      ? (key ? (await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.urlKey, key), isNull(jobs.deletedAt))).limit(1))[0] : undefined)
      : await findDuplicate(tx, key, input.company, input.title);
    if (twin) return { id: twin.id, existed: true };
    const id = newId();
    const data = { ...input, ...newFieldsOf(input) };
    const appliedAt = isSent(status) ? (data.appliedAt ?? now) : null;
    await tx.insert(jobs).values({
      ...data,
      id,
      status,
      urlKey: key,
      source: data.url ? new URL(data.url).hostname.replace(/^www\./, '') : '',
      appliedAt,
      createdAt: now,
      updatedAt: now,
    });
    // "Applied" starts when the application was sent, not when it was added here: Gmail's found
    // applications and the owner's own date both know that day, and the timeline must match it.
    const at = status === 'applied' ? (appliedAt ?? now) : now;
    await tx.insert(statusEvents).values({ id: newId(), jobId: id, status, at });
    return { id, existed: false };
  });
}

export async function updateJob(db: Db, id: string, input: JobInput): Promise<{ identityChanged: boolean }> {
  const parsedNew = newFieldsOf(input);
  return writeJobs(db, async (tx) => {
    const [job] = await tx.select({
      id: jobs.id, company: jobs.company, title: jobs.title, appliedAt: jobs.appliedAt, createdAt: jobs.createdAt,
      salary: jobs.salary, arrangement: jobs.arrangement, tags: jobs.tags, favourite: jobs.favourite,
    }).from(jobs).where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    // The form always sends a day, turned into its moment at the input boundary. Saving notes on
    // the same day must not rewrite the moment the application actually went out; only a changed
    // day moves the date sent and its history.
    const next = input.appliedAt;
    const sameDay = !!job?.appliedAt && !!next && dayOf(job.appliedAt) === dayOf(next);
    const appliedAt = !next ? null : sameDay ? job!.appliedAt : next;
    // A caller that leaves a new field out (an older MCP patch, say) keeps what is stored;
    // the form always sends them, so clearing one is still possible on purpose.
    const extras = {
      salary: input.salary === undefined ? (job?.salary ?? '') : parsedNew.salary,
      arrangement: input.arrangement === undefined ? (job?.arrangement ?? null) : parsedNew.arrangement,
      tags: input.tags === undefined ? (job?.tags ?? []) : parsedNew.tags,
      favourite: input.favourite === undefined ? (job?.favourite ?? false) : parsedNew.favourite,
    };
    await tx.update(jobs)
      .set({
        ...input,
        ...extras,
        appliedAt,
        urlKey: input.url ? urlKey(input.url) : '',
        updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')`,
      })
      .where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    // The date the owner types is the application date, so the history follows it too.
    if (job?.appliedAt && next && !sameDay) {
      await retimeAppliedEvent(tx, job, job.appliedAt, appliedAt!);
    }
    const identityChanged = !!job && (job.company !== input.company || job.title !== input.title);
    return { identityChanged };
  });
}

export async function deleteJob(db: Db, id: string): Promise<void> {
  await writeJobs(db, async (tx) => {
    const [job] = await tx.select({ updatedAt: jobs.updatedAt }).from(jobs)
      .where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
    if (job) await markDeleted(tx, id, new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1)));
  });
}

/**
 * Marks a job deleted. `at` is the job's update time, which sync compares to decide whose edit is newer, so a
 * device clock can set it. `deletedAt` is when the server saw the delete and `trashedAt` is the clock the 90
 * days in Trash count from (the migration that added it started it for jobs already deleted), so a wrong device
 * clock can neither erase a job early nor keep it forever. A repeat delete keeps the first of both.
 */
export async function markDeleted(db: Db, id: string, at: Date, now = new Date()) {
  const [deleted] = await db.update(jobs)
    .set({
      deletedAt: sql`coalesce(${jobs.deletedAt}, ${sql.param(now, jobs.deletedAt)})`,
      trashedAt: sql`coalesce(${jobs.trashedAt}, ${sql.param(now, jobs.trashedAt)})`,
      updatedAt: at,
    })
    .where(eq(jobs.id, id)).returning();
  return deleted;
}
