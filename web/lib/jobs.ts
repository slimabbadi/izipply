import { and, asc, desc, eq, inArray, isNotNull, isNull, not, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Status } from '@shared/types';
import { ARRANGEMENTS, STATUSES, isSent } from '@shared/types';
import type { PostingDetails } from '@shared/types';
import { urlKey } from '@shared/job';
import { sanitizeCompanyMeta, sanitizeItems, withCleanDetails } from '@shared/job-details';
import { norm } from '@shared/text';
import { activityFile, type ActivityFile } from './activities';
import type { Db } from './db';
import { emails, jobAliases, jobActivities, jobPrepNotes, jobReferences, jobs, jobViews, LINKED_EMAIL_STATES, statusEvents, supersededStatusEvents } from './db/schema';
import { dayMoment, dayOf } from './dates';
import { fileTime } from './file-time';
import { hasJobReference, jobReferenceSchema, type JobReference } from './job-reference';
import { prepNoteInput } from './prep';
import { POSTING_TEXT_LIMIT, sanitizePostingText } from './posting-text';
import { stripUnprintable } from './unprintable';
import { CHANNEL, notify } from './live';

const newId = () => crypto.randomUUID();
export { isSent };

/**
 * Runs a write that touches jobs. The advisory lock is held to commit, so these writes run one at a time.
 *
 * Lock order: this lock, then the Gmail connection (whileConnected), then job rows, then downloaded mail
 * (gmail_messages), then emails, then the tables that hang off a job.
 *
 * Because writers holding this lock never run side by side, the order in which one of them takes rows can't
 * deadlock it against another: addFoundJob, acceptReplies and undoAcceptedReplies take emails before the job,
 * safely. Every transaction that locks a job and changes mail must hold this lock too (linkFound, storeEmail).
 */
export function writeJobs<T>(db: Db, write: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    // Keep revision order equal to commit order, so a pull cannot skip an uncommitted write.
    await tx.execute(sql`select pg_advisory_xact_lock(45121, 1)`);
    return write(tx);
  });
}

export async function resolveJobId(db: Db, id: string): Promise<string> {
  const [alias] = await db.select({ id: jobAliases.jobId }).from(jobAliases).where(eq(jobAliases.id, id));
  return alias?.id ?? id;
}

export async function findDuplicate(db: Db, key: string, company: string, title: string) {
  return (await listJobs(db)).find(
    (j) => (key && j.urlKey === key) ||
      (company && title && norm(j.company) === norm(company) && norm(j.title) === norm(title)),
  );
}

/**
 * The live jobs one add would sit beside: company and role both match, normalised. Nothing wider,
 * so another role at the same company is its own job and its own application. Empty halves never
 * match, and deleted jobs never do.
 */
export async function similarJobs(db: Db, company: string, title: string) {
  const wanted = { company: norm(company), title: norm(title) };
  if (!wanted.company || !wanted.title) return [];
  const rows = await db
    .select({ id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status })
    .from(jobs)
    .where(isNull(jobs.deletedAt));
  return rows.filter((job) => norm(job.company) === wanted.company && norm(job.title) === wanted.title);
}

const metaValue = z.string().optional();
/** Posting details as a form or a file carries them, cleaned by the same rules as a sync push. */
const details = {
  companyMeta: z.object({
    website: metaValue, industry: metaValue, size: metaValue, description: metaValue,
    employmentType: metaValue, salary: metaValue, workMode: metaValue,
  }).transform(sanitizeCompanyMeta).optional(),
  requirements: z.array(z.string()).transform(sanitizeItems).optional(),
  tasks: z.array(z.string()).transform(sanitizeItems).optional(),
};

/** New job fields only; existing text fields keep the rules they had before these fields existed. */
const cleanSalary = z.string().transform(stripUnprintable).transform((value) => value.trim()).pipe(z.string().max(120));
const cleanTag = z.string().transform(stripUnprintable).transform((value) => value.trim())
  .pipe(z.string().min(1).max(40));
const arrangementSchema = z.enum(ARRANGEMENTS).nullable();
const tagsSchema = z.array(cleanTag).max(20);

export const jobInput = z.object({
  company: z.string().trim().max(200),
  title: z.string().trim().max(300),
  location: z.string().trim().max(200),
  // Rendered as a link, so nothing but http(s).
  url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
  notes: z.string().max(20_000),
  salary: cleanSalary.default(''),
  arrangement: arrangementSchema.default(null),
  tags: tagsSchema.default([]),
  favourite: z.boolean().default(false),
  appliedAt: z.date().nullable(),
  // Absent leaves a saved job's details alone.
  ...details,
});
/** What callers may pass: the new fields are optional, so older callers stay valid. */
export type JobInput = z.input<typeof jobInput>;

/** Parses only the new fields, leaving everything master already accepted untouched. */
function newFieldsOf(input: JobInput) {
  return {
    salary: input.salary === undefined ? '' : cleanSalary.parse(input.salary),
    arrangement: input.arrangement === undefined ? null : arrangementSchema.parse(input.arrangement),
    tags: input.tags === undefined ? [] : tagsSchema.parse(input.tags),
    favourite: input.favourite === undefined ? false : z.boolean().parse(input.favourite),
  };
}

/** The details the job page edits. A key that is present replaces that detail; an absent one is left alone. */
export const jobDetailsInput = z.object(details);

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

/** The board and Today need searchable job fields and only metadata from linked mail. */
export function listJobCards(db: Db) {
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
  return db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, location: jobs.location,
    source: jobs.source, status: jobs.status, notes: jobs.notes, salary: jobs.salary,
    arrangement: jobs.arrangement, tags: jobs.tags, favourite: jobs.favourite,
    appliedAt: jobs.appliedAt, noResponseAt: jobs.noResponseAt, createdAt: jobs.createdAt,
    updatedAt: sql`greatest(${jobs.updatedAt}, ${mail.latest})`.mapWith(jobs.updatedAt),
    subjects: mail.subjects, disputed: mail.disputed, latestEmail: mail.latest, unread: mail.unread,
  }).from(jobs).leftJoin(mail, eq(mail.jobId, jobs.id)).where(isNull(jobs.deletedAt)).orderBy(desc(jobs.updatedAt), jobs.id);
}

export function jobCard(row: Awaited<ReturnType<typeof listJobCards>>[number]) {
  const { appliedAt, noResponseAt, createdAt, updatedAt, subjects, disputed, latestEmail, unread, ...job } = row;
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
  const [events, mail, blocked] = await Promise.all([
    db.select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at }).from(statusEvents).where(eq(statusEvents.jobId, id)),
    // The same states the reply marker counts, so a marker never points at mail this page hides.
    db.select({
      id: emails.id, from: emails.from, subject: emails.subject, excerpt: emails.excerpt,
      receivedAt: emails.receivedAt, state: emails.state, filedAt: emails.filedAt,
      // Read with the mail itself, so what counts as new is exactly what this list holds.
      unseen: sql<boolean>`${emails.filedAt} > coalesce(${jobViews.viewedAt}, 'epoch'::timestamptz)`,
    }).from(emails).leftJoin(jobViews, eq(jobViews.jobId, emails.jobId))
      .where(and(eq(emails.jobId, id), inArray(emails.state, LINKED_EMAIL_STATES))),
    supersededEvents(db, id),
  ]);
  return {
    job: {
      ...job, postingText: job.postingText ?? '', companyMeta: job.companyMeta ?? {},
      requirements: job.requirements ?? [], tasks: job.tasks ?? [],
    },
    events,
    emails: mail,
    undo: latestStatusChange(job, events, blocked.undoneAt),
  };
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

const byTime = (a: { id: string; at: Date }, b: { id: string; at: Date }) =>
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

export async function updateJob(db: Db, id: string, input: JobInput): Promise<void> {
  const parsedNew = newFieldsOf(input);
  await writeJobs(db, async (tx) => {
    const [job] = await tx.select({
      id: jobs.id, appliedAt: jobs.appliedAt, createdAt: jobs.createdAt,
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
  });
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

type StatusEventRow = { id: string; status: Status; at: Date };

/** A fresh id after the newest event when both fall at the same instant. */
function newStatusEventId(newest: StatusEventRow | undefined, at: Date): string {
  let id = newId();
  while (newest && at.getTime() === newest.at.getTime() && byTime({ id, at }, newest) <= 0) id = newId();
  return id;
}

/**
 * Applies the status an accepted reply chooses at the email's time. A rejection is recorded even
 * when the job is already rejected, unless that exact rejection is already the newest event; other
 * repeated statuses stay no-ops. An email older than a status the owner set later by hand joins
 * the timeline without moving the job back. Returns the change only when the status moved.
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
  const events = await tx
    .select({ id: statusEvents.id, status: statusEvents.status, at: statusEvents.at })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, jobId))
    .orderBy(asc(statusEvents.at), asc(statusEvents.id));
  const newest = events.at(-1);
  if (job.status === status) {
    if (status !== 'rejected') return null;
    if (newest && newest.status === 'rejected' && newest.at.getTime() === at.getTime()) return null;
  }
  const event = { id: newStatusEventId(newest, at), jobId, status, at };
  await tx.insert(statusEvents).values(event);
  const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
  // The application's own event carries the real date sent, which can be earlier than a reply
  // that arrived later. Every other newer event is a status the owner set later by hand.
  const blocking = [...events].reverse().find((entry) =>
    !(entry.status === 'applied' && job.appliedAt != null && entry.at.getTime() === job.appliedAt.getTime()));
  const newestNow = !blocking || byTime(event, blocking) > 0;
  if (newestNow && job.status !== status) {
    const appliedAt = isSent(status) ? (job.appliedAt ?? at) : null;
    await tx.update(jobs).set({ status, appliedAt, noResponseAt: null, updatedAt })
      .where(eq(jobs.id, jobId));
    return { eventId: event.id, updatedAt };
  }
  // The event still reaches other devices even when it does not change the status.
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
  const ordered = [...events].sort(byTime);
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
      .from(statusEvents).where(eq(statusEvents.jobId, id)).orderBy(asc(statusEvents.at), asc(statusEvents.id));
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

const time = fileTime;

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
  history: z.array(z.object({ status: z.enum(STATUSES), at: time })).default([]),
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
  let added = 0;
  let filled = 0;
  for (const { history, appliedAt, reference, activities, prepNotes, ...job } of backup) {
    const safeUrl = /^https?:\/\//i.test(job.url) ? job.url : '';
    const key = safeUrl ? urlKey(safeUrl) : '';
    const knownId = await resolveJobId(tx, job.id);
    if (knownId !== job.id) {
      if (await attachExtras(tx, knownId, reference, activities, job, prepNotes)) filled++;
      continue;
    }
    const [existing] = await tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, job.id));
    if (existing) {
      if (await attachExtras(tx, job.id, reference, activities, job, prepNotes)) filled++;
      continue;
    }
    const twin = await findDuplicate(tx, key, job.company, job.title);
    if (twin) {
      await tx.insert(jobAliases).values({ id: job.id, jobId: twin.id });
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
    if (history.length) {
      await tx.insert(statusEvents).values(history.map((h) => ({ id: newId(), jobId: job.id, ...h })));
      await repairLateAppliedEvent(tx, { id: job.id, createdAt: job.createdAt, appliedAt: appliedAt ?? null });
    }
    if (hasJobReference(reference)) {
      await tx.insert(jobReferences).values({ jobId: job.id, ...reference, updatedAt: new Date() });
    }
    if (activities.length) {
      const now = new Date();
      await tx.insert(jobActivities).values(activities.map((a) => ({
        jobId: job.id, kind: a.kind, day: a.day, time: a.time, notes: a.notes,
        completedAt: a.completedAt != null ? new Date(a.completedAt) : null,
        createdAt: now, updatedAt: now,
      })));
    }
    if (prepNotes.length) {
      await tx.insert(jobPrepNotes).values(prepNotes.map((note) => ({
        jobId: job.id, notes: note.notes, questions: note.questions,
        createdAt: note.createdAt, updatedAt: note.createdAt,
      })));
    }
  }
  return { added, skipped: backup.length - added, filled };
}
