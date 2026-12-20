import { and, desc, eq, isNull, or, sql, type SQLWrapper } from 'drizzle-orm';
import { norm } from '@shared/text';
import type { Db } from '../db';
import { jobs } from '../db/schema';

/** The identity columns a duplicate check reads; no job text or notes are loaded just to compare names. */
export interface DuplicateRow {
  id: string;
  urlKey: string;
  company: string;
  title: string;
}

/**
 * `norm` from @shared/text as a Postgres expression over one column. Keep the steps in the same
 * order: lowercase, spell umlauts, decompose, drop combining marks and apostrophes, collapse the
 * rest to spaces. A mismatch here changes which jobs count as duplicates.
 */
const NORMALISE_CHARS = Array.from({ length: 0x37 }, (_, index) => String.fromCharCode(0x300 + index)).join('') + '’\'`';
const sqlNorm = (column: SQLWrapper) => sql`btrim(regexp_replace(translate(normalize(replace(replace(replace(replace(lower(${column}), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'ß', 'ss'), NFD), ${NORMALISE_CHARS}, ''), '[^a-z0-9]+', ' ', 'g'))`;

const matches = (job: DuplicateRow, key: string, company: string, title: string) =>
  (!!key && job.urlKey === key)
  || (!!company && !!title && norm(job.company) === norm(company) && norm(job.title) === norm(title));

/**
 * The live job already tracked under this link, or under this company and role after normalisation.
 * Only the identity columns are fetched, and the database filters them with the same normalisation,
 * so a single check never reads the whole board or its large text columns. The JS check keeps the
 * exact normalisation semantics even if Postgres's collation maps an exotic character differently.
 */
export async function findDuplicate(db: Db, key: string, company: string, title: string): Promise<DuplicateRow | undefined> {
  const link = key ? eq(jobs.urlKey, key) : undefined;
  const identity = company && title
    ? and(
      sql`${sqlNorm(jobs.company)} = ${norm(company)}`,
      sql`${sqlNorm(jobs.title)} = ${norm(title)}`,
    )
    : undefined;
  if (!link && !identity) return undefined;
  const rows = await db
    .select({ id: jobs.id, urlKey: jobs.urlKey, company: jobs.company, title: jobs.title })
    .from(jobs)
    .where(and(isNull(jobs.deletedAt), or(link, identity)))
    .orderBy(desc(jobs.updatedAt));
  return rows.find((job) => matches(job, key, company, title));
}

/** The live job maps an import or restore batch loads in one query and then keeps current. */
export interface DuplicateIndex {
  find(key: string, company: string, title: string): DuplicateRow | undefined;
  add(job: DuplicateRow & { updatedAt: Date }): void;
}

interface IndexedDuplicate extends DuplicateRow {
  updatedAt: Date;
  order: number;
}

const identityKey = (company: string, title: string) => `${norm(company)}\n${norm(title)}`;

/** The row an updated-at-descending scan would have reached first. */
const precedes = (candidate: IndexedDuplicate, current: IndexedDuplicate) =>
  candidate.updatedAt.getTime() > current.updatedAt.getTime()
  || (candidate.updatedAt.getTime() === current.updatedAt.getTime() && candidate.order < current.order);

class LiveDuplicates implements DuplicateIndex {
  private readonly byUrl = new Map<string, IndexedDuplicate>();
  private readonly byIdentity = new Map<string, IndexedDuplicate>();
  private nextOrder = 0;

  add(job: DuplicateRow & { updatedAt: Date }) {
    const entry = { ...job, order: this.nextOrder++ };
    if (entry.urlKey) this.remember(this.byUrl, entry.urlKey, entry);
    // Store rows whose normalised names are empty too: a non-empty query such as "!!!" normalises to
    // empty and matches them, as the previous full scan did.
    this.remember(this.byIdentity, identityKey(entry.company, entry.title), entry);
  }

  private remember(map: Map<string, IndexedDuplicate>, key: string, entry: IndexedDuplicate) {
    const current = map.get(key);
    if (!current || precedes(entry, current)) map.set(key, entry);
  }

  find(key: string, company: string, title: string): DuplicateRow | undefined {
    const link = key ? this.byUrl.get(key) : undefined;
    const identity = company && title ? this.byIdentity.get(identityKey(company, title)) : undefined;
    const hit = !link ? identity : !identity ? link : precedes(link, identity) ? link : identity;
    return hit && { id: hit.id, urlKey: hit.urlKey, company: hit.company, title: hit.title };
  }
}

/** Reads the live jobs' identity columns once, for a batch that would otherwise scan per row. */
export async function loadDuplicateIndex(db: Db): Promise<DuplicateIndex> {
  const rows = await db
    .select({ id: jobs.id, urlKey: jobs.urlKey, company: jobs.company, title: jobs.title, updatedAt: jobs.updatedAt })
    .from(jobs)
    .where(isNull(jobs.deletedAt))
    .orderBy(desc(jobs.updatedAt));
  const index = new LiveDuplicates();
  for (const row of rows) index.add(row);
  return index;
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
