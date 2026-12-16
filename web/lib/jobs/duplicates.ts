import { isNull } from 'drizzle-orm';
import { norm } from '@shared/text';
import type { Db } from '../db';
import { jobs } from '../db/schema';
import { listJobs } from './cards';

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
