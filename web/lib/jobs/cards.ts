import { and, asc, desc, eq, inArray, isNull, not, sql } from 'drizzle-orm';
import { norm } from '@shared/text';
import type { Db } from '../db';
import { emails, jobActivities, jobs, jobViews, LINKED_EMAIL_STATES, statusEvents } from '../db/schema';
import { dayOf } from '../dates';
import { statusEventOrder } from '../status-event-order';
import { loadJobTimeline } from './timeline';

export function listJobs(db: Db) {
  return db.select().from(jobs).where(isNull(jobs.deletedAt)).orderBy(desc(jobs.updatedAt));
}

/** Most companies the autocomplete offers; older names stay on the jobs but out of the list. */
export const COMPANY_LIMIT = 500;

/**
 * Company names already on the board, for the Add job and job page autocomplete. Names that match
 * after normalisation (case, umlauts, spacing) are one choice, keeping the most recently used
 * spelling, and the list stops at 500 so it stays cheap to send and draw.
 */
export async function companyOptions(db: Db): Promise<{ company: string }[]> {
  // Group raw spellings by recency first, then de-duplicate by their normalised form. Fetching
  // twice the cap leaves room for variants without reading the whole table.
  const rows = await db.select({ company: jobs.company }).from(jobs)
    .where(and(isNull(jobs.deletedAt), sql`btrim(${jobs.company}) <> ''`))
    .groupBy(jobs.company)
    .orderBy(sql`max(${jobs.createdAt}) desc`, asc(jobs.company))
    .limit(COMPANY_LIMIT * 2);

  const seen = new Set<string>();
  const options: { company: string }[] = [];
  for (const row of rows) {
    const company = row.company.trim();
    const key = norm(company);
    if (!company || seen.has(key)) continue;
    seen.add(key);
    options.push({ company });
    if (options.length === COMPANY_LIMIT) break;
  }
  return options;
}

/** The posting addresses of the given jobs. */
export async function jobLinks(db: Db, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: jobs.id, url: jobs.url }).from(jobs).where(and(inArray(jobs.id, ids), isNull(jobs.deletedAt)));
  return new Map(rows.map((row) => [row.id, row.url]));
}

/**
 * Per job: when its latest follow-up was marked done, from where the wait for an answer starts over, and the day of the
 * next interview still to come.
 */
function scheduleFacts(db: Db, today: string) {
  return db.select({
    jobId: jobActivities.jobId,
    at: sql`max(${jobActivities.completedAt}) filter (where ${jobActivities.kind} = 'follow-up')`.mapWith(jobActivities.completedAt).as('followed_up_at'),
    interviewDay: sql<string | null>`min(${jobActivities.day}) filter (where ${jobActivities.kind} = 'interview' and ${jobActivities.completedAt} is null and ${jobActivities.day} >= ${today})`.as('interview_day'),
  }).from(jobActivities).groupBy(jobActivities.jobId).as('schedule_facts');
}

/**
 * Narrow job projection for Home: skips full notes, tags, salary and the emails subject aggregation
 * that Home never displays, loading only what Waiting to hear, Sent chart and ReplyList need.
 */
export function listHomeJobs(db: Db) {
  const followedUp = db.select({
    jobId: jobActivities.jobId,
    at: sql`max(${jobActivities.completedAt})`.mapWith(jobActivities.completedAt).as('followed_up_at'),
  }).from(jobActivities)
    .where(and(eq(jobActivities.kind, 'follow-up'), sql`${jobActivities.completedAt} is not null`))
    .groupBy(jobActivities.jobId).as('home_followed_up');
  return db.select({
    id: jobs.id,
    company: jobs.company,
    title: jobs.title,
    status: jobs.status,
    appliedAt: jobs.appliedAt,
    noResponseAt: jobs.noResponseAt,
    followedUpAt: followedUp.at,
  }).from(jobs)
    .leftJoin(followedUp, eq(followedUp.jobId, jobs.id))
    .where(isNull(jobs.deletedAt))
    .orderBy(desc(jobs.updatedAt), jobs.id);
}

/** The board and Today need searchable job fields and only metadata from linked mail. */
export function listJobCards(db: Db, today = dayOf(new Date())) {
  const mail = db.select({
    jobId: emails.jobId,
    subjects: sql<string[]>`array_agg(${emails.subject})`.as('subjects'),
    latest: sql`max(${emails.receivedAt})`.mapWith(emails.receivedAt).as('latest'),
    disputed: sql<boolean>`bool_or(${emails.wordsKind} is distinct from ${emails.kind} and ${emails.wordsKind} is not null)`.as('disputed'),
    // Replies found after the owner last opened the job. Filed time, not delivery: a reply can be
    // days old when the job or the search reaches it. A job never opened counts them all.
    unread: sql<number>`count(*) filter (where ${emails.filedAt} > coalesce(${jobViews.viewedAt}, 'epoch'::timestamptz))::int`.as('unread'),
  }).from(emails).leftJoin(jobViews, eq(jobViews.jobId, emails.jobId))
    .where(and(sql`${emails.jobId} is not null`, inArray(emails.state, LINKED_EMAIL_STATES)))
    .groupBy(emails.jobId, jobViews.viewedAt).as('job_mail');
  const planned = scheduleFacts(db, today);
  return db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, location: jobs.location,
    source: jobs.source, status: jobs.status, notes: jobs.notes, salary: jobs.salary,
    arrangement: jobs.arrangement, tags: jobs.tags, favourite: jobs.favourite,
    appliedAt: jobs.appliedAt, noResponseAt: jobs.noResponseAt, createdAt: jobs.createdAt,
    updatedAt: sql`greatest(${jobs.updatedAt}, ${mail.latest})`.mapWith(jobs.updatedAt),
    subjects: mail.subjects, disputed: mail.disputed, latestEmail: mail.latest, unread: mail.unread,
    followedUpAt: planned.at, interviewDay: planned.interviewDay,
  }).from(jobs).leftJoin(mail, eq(mail.jobId, jobs.id)).leftJoin(planned, eq(planned.jobId, jobs.id)).where(isNull(jobs.deletedAt)).orderBy(desc(jobs.updatedAt), jobs.id);
}

export function jobCard(row: Awaited<ReturnType<typeof listJobCards>>[number]) {
  const { appliedAt, noResponseAt, createdAt, updatedAt, subjects, disputed, latestEmail, unread, followedUpAt: _followedUpAt, interviewDay: _interviewDay, ...job } = row;
  return {
    ...job, appliedAt: appliedAt?.getTime() ?? null, noResponseAt: noResponseAt?.getTime() ?? null,
    createdAt: createdAt.getTime(), updatedAt: updatedAt.getTime(),
    receivedAt: latestEmail?.getTime(), text: subjects ?? [], hasReplies: !!subjects?.length, disputed: disputed ?? false,
    newReplies: unread ?? 0,
  };
}

/**
 * Records that the owner has seen one job's mail filed up to `through`, inside the caller's
 * transaction. It only ever moves forward, so a late or repeated acknowledgement cannot bring back
 * or hide anything. Display-only: no status, email state or timeline entry changes.
 */
export async function seeJob(db: Db, jobId: string, through: Date): Promise<void> {
  await db.insert(jobViews).values({ jobId, viewedAt: through })
    .onConflictDoUpdate({ target: jobViews.jobId, set: { viewedAt: sql`greatest(${jobViews.viewedAt}, excluded.viewed_at)` } });
}

/**
 * seeJob for the replies an owner action just filed. It stops short of any other reply on the job
 * that is still new, so acting on one never clears the marker for another.
 */
export async function seeMail(db: Db, jobId: string, emailIds: string[]): Promise<void> {
  const acted = inArray(emails.id, emailIds);
  const [mail] = await db
    .select({
      newest: sql`max(${emails.filedAt}) filter (where ${acted})`.mapWith(emails.filedAt),
      otherNew: sql`min(${emails.filedAt}) filter (where ${not(acted)} and ${emails.filedAt} > coalesce(${jobViews.viewedAt}, 'epoch'::timestamptz))`.mapWith(emails.filedAt),
    })
    .from(emails)
    .leftJoin(jobViews, eq(jobViews.jobId, emails.jobId))
    .where(and(eq(emails.jobId, jobId), inArray(emails.state, LINKED_EMAIL_STATES)));
  const { newest, otherNew } = mail!;
  if (!newest) return;
  await seeJob(db, jobId, otherNew && otherNew <= newest ? new Date(otherNew.getTime() - 1) : newest);
}

/** seeJob for a job that may be gone: a deleted job is left alone. */
export async function markJobViewed(db: Db, jobId: string, through: Date): Promise<boolean> {
  const [job] = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
  if (!job) return false;
  await seeJob(db, jobId, through);
  return true;
}

export async function getJob(db: Db, id: string) {
  const [job] = await db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, location: jobs.location, url: jobs.url,
    notes: jobs.notes, salary: jobs.salary, arrangement: jobs.arrangement, tags: jobs.tags,
    favourite: jobs.favourite, postingText: jobs.postingText, companyMeta: jobs.companyMeta,
    requirements: jobs.requirements, tasks: jobs.tasks, status: jobs.status, createdAt: jobs.createdAt,
    appliedAt: jobs.appliedAt, noResponseAt: jobs.noResponseAt,
  }).from(jobs).where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
  if (!job) return undefined;
  const [events, mail, timeline] = await Promise.all([
    db.select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at, undated: statusEvents.undated })
      .from(statusEvents)
      .where(eq(statusEvents.jobId, id)).orderBy(...statusEventOrder('asc')),
    // The same states the reply marker counts, so a marker never points at mail this page hides.
    db.select({
      id: emails.id, from: emails.from, subject: emails.subject, excerpt: emails.excerpt,
      receivedAt: emails.receivedAt, state: emails.state, filedAt: emails.filedAt,
      // Read with the mail itself, so what counts as new is exactly what this list holds.
      unseen: sql<boolean>`${emails.filedAt} > coalesce(${jobViews.viewedAt}, 'epoch'::timestamptz)`,
    }).from(emails).leftJoin(jobViews, eq(jobViews.jobId, emails.jobId))
      .where(and(eq(emails.jobId, id), inArray(emails.state, LINKED_EMAIL_STATES))),
    loadJobTimeline(db, id),
  ]);
  return {
    job: {
      ...job, postingText: job.postingText ?? '', companyMeta: job.companyMeta ?? {},
      requirements: job.requirements ?? [], tasks: job.tasks ?? [],
    },
    events,
    emails: mail,
    undo: timeline.latestUndo(job, events),
  };
}
