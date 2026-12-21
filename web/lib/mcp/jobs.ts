import { and, desc, eq, ilike, isNull, ne, or, sql, type SQLWrapper } from 'drizzle-orm';
import { cleanTitle, urlKey } from '@shared/job';
import { norm, similarity } from '@shared/text';
import type { Status } from '@shared/types';
import type { Db } from '../db';
import { jobs, statusEvents } from '../db/schema';
import { addJob, markDeleted, updateJob, writeJobs, type JobInput } from '../jobs';
import { clearNoResponse } from '../no-response-db';
import { dayOf } from '../dates';
import { statusEventOrder } from '../status-event-order';
import { jobIssues, type JobIssue, type ValidationDuplicate } from './validation';

/** Search stays small enough to read in one answer; the tool refuses to ask for more. */
export const MAX_SEARCH_LIMIT = 50;
/** Status events kept per job. A job with more than this has a story longer than the tool needs. */
const MAX_HISTORY = 100;
const MAX_DUPLICATES = 5;
/** Jobs at one company read to find the few whose role is close. */
const MAX_COMPANY_MATCHES = 50;
/** "Senior Developer" and "Developer" are close; "Frontend Developer" and "Backend Developer" are not. */
const SIMILAR_TITLE = 0.5;
/** Legal forms and filler at the end of a name: "Pixida Group" is "Pixida". */
const COMPANY_SUFFIXES = '( (gmbh|mbh|ag|se|kg|kgaa|ug|co|ev|inc|ltd|llc|corp|group|gruppe|holding|technologies))+$';

export interface JobSummary {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  status: Status;
  appliedOn: string | null;
  updatedAt: string;
  revision: number;
}

export interface JobDetail extends JobSummary {
  notes: string;
  createdAt: string;
  history: { status: Status; on: string | null; at: string | null; undated?: true }[];
  historyTruncated: boolean;
  duplicateCandidates: ValidationDuplicate[];
  issues: JobIssue[];
}

export interface SearchResult {
  jobs: JobSummary[];
  limit: number;
  hasMore: boolean;
}

const summaryColumns = {
  id: jobs.id,
  company: jobs.company,
  title: jobs.title,
  location: jobs.location,
  url: jobs.url,
  status: jobs.status,
  appliedAt: jobs.appliedAt,
  updatedAt: jobs.updatedAt,
  revision: jobs.revision,
};

const detailColumns = {
  ...summaryColumns,
  urlKey: jobs.urlKey,
  notes: jobs.notes,
  createdAt: jobs.createdAt,
};

type SummaryRow = {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  status: Status;
  appliedAt: Date | null;
  updatedAt: Date;
  revision: number;
};

const summary = (row: SummaryRow): JobSummary => ({
  id: row.id,
  company: row.company,
  title: row.title,
  location: row.location,
  url: row.url,
  status: row.status,
  appliedOn: row.appliedAt ? dayOf(row.appliedAt) : null,
  updatedAt: row.updatedAt.toISOString(),
  revision: Number(row.revision),
});

/** LIKE treats these as wildcards, which the owner did not mean when typing a company. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/** A company, role or location search over the live board, limited and newest first. */
export async function searchJobs(
  db: Db,
  input: { query?: string; status?: Status; limit?: number },
): Promise<SearchResult> {
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20), 1), MAX_SEARCH_LIMIT);
  const query = input.query?.trim() ?? '';
  const pattern = `%${escapeLike(query)}%`;
  const rows = await db
    .select(summaryColumns)
    .from(jobs)
    .where(
      and(
        isNull(jobs.deletedAt),
        input.status ? eq(jobs.status, input.status) : undefined,
        query
          ? or(ilike(jobs.company, pattern), ilike(jobs.title, pattern), ilike(jobs.location, pattern))
          : undefined,
      ),
    )
    .orderBy(desc(jobs.updatedAt), jobs.id)
    .limit(limit + 1);
  return {
    jobs: rows.slice(0, limit).map(summary),
    limit,
    hasMore: rows.length > limit,
  };
}

/**
 * Reads one live job with its history and the checks worth seeing before an edit. Gmail messages,
 * posting text, contacts and every other table stay out of this view.
 */
export async function readJob(db: Db, id: string): Promise<JobDetail | undefined> {
  const [row] = await db.select(detailColumns).from(jobs).where(and(eq(jobs.id, id), isNull(jobs.deletedAt)));
  if (!row) return undefined;
  const events = await db
    .select({ status: statusEvents.status, at: statusEvents.at, undated: statusEvents.undated })
    .from(statusEvents)
    .where(eq(statusEvents.jobId, id))
    .orderBy(...statusEventOrder('desc'))
    .limit(MAX_HISTORY + 1);
  const truncated = events.length > MAX_HISTORY;
  // Newest first for the limit, then the oldest first for a timeline the owner reads forwards.
  const history = events.slice(0, MAX_HISTORY).reverse();
  const duplicates = await duplicateCandidates(db, {
    urlKey: row.urlKey,
    company: row.company,
    title: row.title,
    exceptId: row.id,
  });
  return {
    ...summary(row),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    history: history.map((event) => (event.undated
      ? { status: event.status, on: null, at: null, undated: true as const }
      : { status: event.status, on: dayOf(event.at), at: event.at.toISOString() })),
    historyTruncated: truncated,
    duplicateCandidates: duplicates,
    issues: jobIssues(row, history, duplicates),
  };
}

interface DuplicateSubject {
  urlKey: string;
  company: string;
  title: string;
  exceptId?: string;
}

/** A company name without case, punctuation, umlaut spelling or legal form, computed by Postgres for both sides. */
const companyKey = (name: SQLWrapper | string) => sql`regexp_replace(btrim(regexp_replace(
  replace(replace(replace(replace(lower(${name}), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'ß', 'ss'),
  '[^[:alnum:]]+', ' ', 'g')), ${COMPANY_SUFFIXES}, '')`;

/** Too little to tell two postings apart, or roles worded nearly alike. */
function mayBeSame(subject: DuplicateSubject, row: { urlKey: string; title: string }): boolean {
  const [one, other] = [subject.title.trim(), row.title.trim()];
  if (!subject.urlKey || !row.urlKey || !one || !other) return true;
  return similarity(cleanTitle(one), cleanTitle(other)) >= SIMILAR_TITLE;
}

/**
 * The same posting by link, or the same company and role: the app itself treats either as one job.
 * Also the same company under another spelling when the roles can't rule it out, as a hint only.
 */
async function duplicateCandidates(db: Db, subject: DuplicateSubject): Promise<ValidationDuplicate[]> {
  const company = subject.company.trim();
  const title = subject.title.trim();
  const exact = [];
  if (subject.urlKey) exact.push(eq(jobs.urlKey, subject.urlKey));
  if (company && title) {
    exact.push(
      and(
        sql`lower(btrim(${jobs.company})) = ${company.toLowerCase()}`,
        sql`lower(btrim(${jobs.title})) = ${title.toLowerCase()}`,
      ),
    );
  }
  const sameCompany = norm(company) ? sql`${companyKey(jobs.company)} = ${companyKey(company)}` : undefined;
  if (!exact.length && !sameCompany) return [];

  // Exact matches come first, so a busy employer's other roles can't push them out of the page.
  const rows = await db
    .select({ id: jobs.id, company: jobs.company, title: jobs.title, urlKey: jobs.urlKey })
    .from(jobs)
    .where(
      and(
        isNull(jobs.deletedAt),
        subject.exceptId ? ne(jobs.id, subject.exceptId) : undefined,
        or(...exact, sameCompany),
      ),
    )
    .orderBy(...(exact.length ? [sql`coalesce(${or(...exact)}, false) desc`] : []), desc(jobs.updatedAt), jobs.id)
    .limit(MAX_COMPANY_MATCHES);

  return rows.flatMap((row) => {
    const link = !!subject.urlKey && row.urlKey === subject.urlKey;
    const identity =
      !!company && !!title && norm(row.company) === norm(company) && norm(row.title) === norm(title);
    if (!link && !identity && !(sameCompany && mayBeSame(subject, row))) return [];
    return [{
      id: row.id,
      company: row.company,
      title: row.title,
      matches: link ? ('link' as const) : identity ? ('company and role' as const) : ('company' as const),
    }];
  }).slice(0, MAX_DUPLICATES);
}

export interface JobPatch {
  company?: string;
  title?: string;
  location?: string;
  url?: string;
  notes?: string;
  /** Undefined keeps the current date; null clears it. */
  appliedAt?: Date | null;
}

export type EditOutcome =
  | { ok: true; job: JobDetail }
  | { ok: false; reason: 'not_found' | 'stale'; currentRevision?: number };

export type DeleteOutcome =
  | { ok: true; deletedAt: string }
  | { ok: false; reason: 'not_found' | 'stale'; currentRevision?: number };

/** Locks the row so a revision check and the write it guards cannot be split by another writer. */
async function lockedJob(tx: Db, id: string) {
  const [row] = await tx
    .select({
      id: jobs.id,
      company: jobs.company,
      title: jobs.title,
      location: jobs.location,
      url: jobs.url,
      notes: jobs.notes,
      appliedAt: jobs.appliedAt,
      updatedAt: jobs.updatedAt,
      revision: jobs.revision,
    })
    .from(jobs)
    .where(and(eq(jobs.id, id), isNull(jobs.deletedAt)))
    .for('update');
  return row;
}

/**
 * Applies only the fields the owner asked to change, provided the job is still at the revision
 * they were shown. The revision check runs under the same row lock as the write, and the job's
 * normal update path retimes a corrected application date.
 */
export function editJob(
  db: Db,
  id: string,
  expectedRevision: number,
  patch: JobPatch,
): Promise<EditOutcome> {
  return writeJobs(db, async (tx) => {
    const current = await lockedJob(tx, id);
    if (!current) return { ok: false, reason: 'not_found' };
    if (Number(current.revision) !== expectedRevision) {
      return { ok: false, reason: 'stale', currentRevision: Number(current.revision) };
    }
    const input: JobInput = {
      company: patch.company ?? current.company,
      title: patch.title ?? current.title,
      location: patch.location ?? current.location,
      url: patch.url ?? current.url,
      notes: patch.notes ?? current.notes,
      appliedAt: patch.appliedAt === undefined ? current.appliedAt : patch.appliedAt,
    };
    await updateJob(tx, id, input);
    // An accepted agent edit is a real change, so it ends a no-response closure.
    await clearNoResponse(tx, id);
    const job = await readJob(tx, id);
    if (!job) return { ok: false, reason: 'not_found' };
    return { ok: true, job };
  });
}

/**
 * Soft-deletes the job, so the extension sync and a later restore still know about it. The revision
 * check and the marker commit together.
 */
export function softDeleteJob(db: Db, id: string, expectedRevision: number): Promise<DeleteOutcome> {
  return writeJobs(db, async (tx) => {
    const current = await lockedJob(tx, id);
    if (!current) return { ok: false, reason: 'not_found' };
    if (Number(current.revision) !== expectedRevision) {
      return { ok: false, reason: 'stale', currentRevision: Number(current.revision) };
    }
    // Same rule as deleteJob: a deletion is newer than every earlier edit.
    const at = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
    const deleted = await markDeleted(tx, id, at);
    return { ok: true, deletedAt: (deleted.deletedAt ?? at).toISOString() };
  });
}

/** Duplicate check before asking the owner, so a no-op add is never confirmed. */
export async function addDuplicates(
  db: Db,
  input: Pick<JobInput, 'company' | 'title' | 'url'>,
): Promise<ValidationDuplicate[]> {
  const found = await duplicateCandidates(db, {
    urlKey: input.url ? urlKey(input.url) : '',
    company: input.company,
    title: input.title,
  });
  // These refuse the add, so another role at the same company must not be among them.
  return found.filter((job) => job.matches !== 'company');
}

/** Adds through the app's own path, which checks for a twin again under the write lock. */
export function createJob(db: Db, input: JobInput, status: Status) {
  return addJob(db, input, status);
}
