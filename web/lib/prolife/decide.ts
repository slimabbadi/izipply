import { eq } from 'drizzle-orm';
import { norm } from '@shared/text';
import { urlKey } from '@shared/job';
import { isSent } from '@shared/types';
import type { Arrangement, Status } from '@shared/types';
import type { Db } from '../db';
import { jobs, prolifeRecords } from '../db/schema';
import { addJob, resolveJobId, setStatus, writeJobs } from '../jobs';
import { namesAgree } from '../mail-match';
import type { Evidence } from './evidence';
import type { SourceRecord } from './github';

/** A job that may already be this application. The owner decides; nothing is linked by resemblance. */
export interface Match {
  id: string;
  company: string;
  title: string;
  status: Status;
  /** The same posting, which izipply never tracks twice. */
  sameLink: boolean;
  /** In Trash: it has to be restored before it can be linked. */
  trashed: boolean;
  /** Already belongs to another ProLife record. */
  taken: boolean;
}

export type Standing =
  | { kind: 'new'; matches: Match[] }
  | { kind: 'linked'; job: Pick<Match, 'id' | 'company' | 'title' | 'status'>; canApply: boolean }
  | { kind: 'dismissed' }
  | { kind: 'trashed' }
  | { kind: 'erased' };

const ARRANGEMENT: Record<Evidence['manifest']['workMode'], Arrangement | null> = {
  remote: 'remote', hybrid: 'hybrid', onsite: 'on-site', unknown: null,
};

type Known = Pick<SourceRecord, 'source'> & { evidence: Evidence };

/** What izipply already holds for each record, from two narrow reads however many records there are. */
export async function standings(db: Db, records: Known[]): Promise<Map<string, Standing>> {
  const result = new Map<string, Standing>();
  if (!records.length) return result;
  const decided = await db.select({ source: prolifeRecords.source, jobId: prolifeRecords.jobId, evidence: prolifeRecords.evidence })
    .from(prolifeRecords);
  const rows = await db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status, urlKey: jobs.urlKey,
    deletedAt: jobs.deletedAt, purgedAt: jobs.purgedAt,
  }).from(jobs);
  const bySource = new Map(decided.map((row) => [row.source, row]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const taken = new Set(decided.map((row) => row.jobId));
  for (const { source, evidence } of records) {
    const known = bySource.get(source);
    const job = known?.jobId ? byId.get(known.jobId) : undefined;
    if (job) {
      const { id, company, title, status } = job;
      result.set(source, job.purgedAt ? { kind: 'erased' } : job.deletedAt ? { kind: 'trashed' } : {
        kind: 'linked',
        job: { id, company, title, status },
        // Evidence accepted before is never replayed: the owner may have undone it since.
        canApply: !!evidence.submission && !isSent(status) && known!.evidence !== evidence.digest,
      });
      continue;
    }
    if (known && known.evidence === evidence.digest) {
      result.set(source, { kind: 'dismissed' });
      continue;
    }
    const { company, role, sourceUrl } = evidence.manifest;
    const key = urlKey(sourceUrl);
    const matches = rows.filter((row) => !row.purgedAt
      && (row.urlKey === key || (namesAgree(row.company, company) && norm(row.title) === norm(role))));
    result.set(source, {
      kind: 'new',
      matches: matches.map((row) => ({
        id: row.id, company: row.company, title: row.title, status: row.status,
        sameLink: row.urlKey === key, trashed: !!row.deletedAt, taken: taken.has(row.id),
      })),
    });
  }
  return result;
}

export type Decision =
  /** `seen` are the possible matches the owner was shown and chose not to link. */
  | { kind: 'add'; seen: string[] }
  | { kind: 'link'; jobId: string }
  | { kind: 'apply' }
  | { kind: 'dismiss' }
  /** Takes back a dismissal or a link. Jobs keep everything they have. */
  | { kind: 'reset' };

export type Outcome = { state: 'done'; jobId: string | null } | { state: 'stale' };

const STALE: Outcome = { state: 'stale' };
class Moved extends Error {}

/**
 * Stores one decision of the owner. `record` must have been read from GitHub just now, outside this
 * transaction, and `digest` is the evidence the owner was looking at. Everything is checked again under the
 * job write lock, so a second click, a Gmail answer accepted meanwhile or a deleted job changes nothing.
 */
export async function decide(db: Db, record: Known, digest: string, decision: Decision, now = new Date()): Promise<Outcome> {
  const { source, evidence } = record;
  if (evidence.digest !== digest) return STALE;
  try {
    return await writeJobs(db, async (tx): Promise<Outcome> => {
      const standing = (await standings(tx, [record])).get(source)!;
      const store = (jobId: string | null, accepted: string) => tx.insert(prolifeRecords)
        .values({ source, jobId, evidence: accepted, decidedAt: now })
        .onConflictDoUpdate({ target: prolifeRecords.source, set: { jobId, evidence: accepted, decidedAt: now } });

      switch (decision.kind) {
        case 'add': {
          if (standing.kind !== 'new') return STALE;
          const { matches } = standing;
          if (matches.some((match) => !decision.seen.includes(match.id))) return STALE;
          const { company, role, location, sourceUrl, salary, workMode } = evidence.manifest;
          const { id, existed } = await addJob(tx, {
            company, title: role, location, url: sourceUrl, notes: '', salary: salary ?? '',
            arrangement: ARRANGEMENT[workMode], appliedAt: evidence.submission?.submittedAt ?? null,
          }, evidence.submission ? 'applied' : 'saved', now, matches.length > 0);
          // The writer found a job the owner was not shown. Roll back rather than attach to it.
          if (existed) throw new Moved();
          await store(id, digest);
          return { state: 'done', jobId: id };
        }
        case 'link': {
          const jobId = await resolveJobId(tx, decision.jobId);
          if (standing.kind !== 'new'
            || !standing.matches.some((match) => match.id === jobId && !match.trashed && !match.taken)) return STALE;
          await store(jobId, '');
          return { state: 'done', jobId };
        }
        case 'apply': {
          if (standing.kind !== 'linked' || !standing.canApply) return STALE;
          await setStatus(tx, standing.job.id, 'applied', evidence.submission!.submittedAt);
          await store(standing.job.id, digest);
          return { state: 'done', jobId: standing.job.id };
        }
        case 'dismiss': {
          if (standing.kind !== 'new') return STALE;
          await store(null, digest);
          return { state: 'done', jobId: null };
        }
        case 'reset': {
          if (standing.kind !== 'linked' && standing.kind !== 'dismissed') return STALE;
          await tx.delete(prolifeRecords).where(eq(prolifeRecords.source, source));
          return { state: 'done', jobId: null };
        }
      }
    });
  } catch (error) {
    if (error instanceof Moved) return STALE;
    throw error;
  }
}
