import { and, desc, eq, isNull } from 'drizzle-orm';
import { norm } from '@shared/text';
import type { Db } from '../db';
import { namesAgree } from '../mail-match';
import { jobs } from '../db/schema';
import type { Job } from '../db/schema';

/** The identity columns a duplicate check reads; no job text or notes are loaded just to compare names. */
export interface DuplicateRow {
  id: string;
  urlKey: string;
  company: string;
  title: string;
}

/**
 * The live job already tracked under this link, or under this company and role after normalisation.
 * A link-only lookup stays in SQL; company and role matching runs in JS over the narrow live identity
 * columns because Postgres `lower()` depends on the database collation while `norm` does not. Matching
 * never scans the board's large text columns; the full row is read once by primary key for callers
 * that need it.
 */
export async function findDuplicate(db: Db, key: string, company: string, title: string): Promise<Job | undefined> {
  let match: DuplicateRow | undefined;
  if (company && title) {
    match = (await loadDuplicateIndex(db)).find(key, company, title);
  } else if (key) {
    [match] = await db
      .select({ id: jobs.id, urlKey: jobs.urlKey, company: jobs.company, title: jobs.title })
      .from(jobs)
      .where(and(isNull(jobs.deletedAt), eq(jobs.urlKey, key)))
      .orderBy(desc(jobs.updatedAt))
      .limit(1);
  }
  if (!match) return undefined;
  const [job] = await db.select().from(jobs).where(eq(jobs.id, match.id));
  return job;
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
  return rows.filter((job) => namesAgree(job.company, company) && norm(job.title) === wanted.title);
}
