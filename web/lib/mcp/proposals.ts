import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { urlKey } from '@shared/job';
import { norm } from '@shared/text';
import { STATUSES, type Status } from '@shared/types';
import { dayOf } from '../dates';
import type { Db } from '../db';
import { jobs, mcpProposals, type ProposalKind } from '../db/schema';
import { jobInput, writeJobs, type JobInput } from '../jobs';
import { CHANNEL, notify } from '../live';
import { addDuplicates, createJob, editJob, readJob, softDeleteJob, type JobDetail, type JobPatch } from './jobs';
import type { ValidationDuplicate } from './validation';

/** More waiting suggestions than the owner will ever read; a runaway agent stops here. */
export const MAX_PENDING_PROPOSALS = 200;
export const MAX_REASON = 200;

const reason = z.string().trim().max(MAX_REASON).optional();
const moment = z.iso.datetime().nullable();
const fields = jobInput.pick({ company: true, title: true, location: true, url: true, notes: true });
const PAYLOAD = {
  add: z.object({ job: fields.extend({ appliedAt: moment }), status: z.enum(STATUSES), reason }),
  edit: z.object({ patch: fields.partial().extend({ appliedAt: moment.optional() }), reason }),
  delete: z.object({ reason }),
};
/** The values an edit would replace. A deletion keeps the job's name. */
const snapshotFields = z.object({
  company: z.string().optional(),
  title: z.string().optional(),
  location: z.string().optional(),
  url: z.string().optional(),
  notes: z.string().optional(),
  appliedOn: z.string().nullable().optional(),
});

const LABELS = { company: 'Company', title: 'Role', location: 'Location', url: 'Link', notes: 'Notes' } as const;
const TEXT_FIELDS = Object.keys(LABELS) as (keyof typeof LABELS)[];

export interface ProposalSource {
  tokenName: string;
  reason?: string;
}

type Queued = { ok: true; proposalId: string };

export type ProposeAddOutcome =
  | Queued
  | { ok: false; reason: 'duplicate'; duplicates: ValidationDuplicate[] }
  | { ok: false; reason: 'queue_full' };

export type ProposeChangeOutcome =
  | Queued
  | { ok: false; reason: 'not_found' | 'no_changes' | 'queue_full' }
  | { ok: false; reason: 'stale'; currentRevision: number };

const pending = eq(mcpProposals.status, 'pending');

/**
 * Stores a proposal, or returns the pending one that already says the same. A different one for the
 * same target replaces it under a new id, so an Accept aimed at the old card can't apply new content.
 */
async function enqueue(
  tx: Db,
  row: Pick<typeof mcpProposals.$inferInsert, 'kind' | 'jobId' | 'expectedRevision' | 'payload' | 'snapshot' | 'tokenName'>,
  replaces: { id: string; same: boolean } | undefined,
): Promise<Queued | { ok: false; reason: 'queue_full' }> {
  if (replaces?.same) return { ok: true, proposalId: replaces.id };
  if (replaces) await tx.delete(mcpProposals).where(eq(mcpProposals.id, replaces.id));
  else if ((await pendingProposalCount(tx)) >= MAX_PENDING_PROPOSALS) return { ok: false, reason: 'queue_full' };
  const proposalId = crypto.randomUUID();
  await tx.insert(mcpProposals).values({ ...row, id: proposalId });
  await notify(tx, CHANNEL.changed);
  return { ok: true, proposalId };
}

/** What two additions must share to count as one: the day sent, not the moment it was defaulted. */
const addContent = ({ job, status, reason: why }: z.infer<typeof PAYLOAD.add>) =>
  JSON.stringify([{ ...job, appliedAt: job.appliedAt && dayOf(new Date(job.appliedAt)) }, status, why]);

/** Queues an addition. A job already on the board is refused, as the direct write would be. */
export function proposeAddJob(db: Db, input: JobInput, status: Status, source: ProposalSource): Promise<ProposeAddOutcome> {
  const payload = PAYLOAD.add.parse({
    job: { ...input, appliedAt: input.appliedAt?.toISOString() ?? null },
    status,
    reason: source.reason || undefined,
  });
  const { job } = payload;
  return writeJobs(db, async (tx) => {
    const duplicates = await addDuplicates(tx, job);
    if (duplicates.length) return { ok: false, reason: 'duplicate', duplicates };
    const waiting = await tx
      .select({ id: mcpProposals.id, payload: mcpProposals.payload })
      .from(mcpProposals)
      .where(and(pending, eq(mcpProposals.kind, 'add')));
    const key = job.url ? urlKey(job.url) : '';
    let replaces: { id: string; same: boolean } | undefined;
    for (const row of waiting) {
      const other = PAYLOAD.add.safeParse(row.payload).data;
      if (!other) continue;
      const same = addContent(other) === addContent(payload);
      const sameLink = !!key && !!other.job.url && urlKey(other.job.url) === key;
      const sameRole = !!job.company && !!job.title &&
        norm(other.job.company) === norm(job.company) && norm(other.job.title) === norm(job.title);
      if (same || sameLink || sameRole) {
        replaces = { id: row.id, same };
        break;
      }
    }
    return enqueue(tx, { kind: 'add', payload, tokenName: source.tokenName }, replaces);
  });
}

/** The pending proposal of this kind for one job. */
async function pendingFor(tx: Db, jobId: string, kind: ProposalKind) {
  const [row] = await tx
    .select({ id: mcpProposals.id, expectedRevision: mcpProposals.expectedRevision, payload: mcpProposals.payload })
    .from(mcpProposals)
    .where(and(pending, eq(mcpProposals.jobId, jobId), eq(mcpProposals.kind, kind)));
  return row;
}

/** The fields of a patch that differ from the job, by the rules the direct edit uses. */
function changedPatch(job: JobDetail, patch: JobPatch): JobPatch {
  const changed: JobPatch = {};
  for (const key of TEXT_FIELDS) {
    if (patch[key] !== undefined && patch[key] !== job[key]) changed[key] = patch[key];
  }
  // A job keeps the moment it was sent while the day stays the same, so only the day counts.
  if (patch.appliedAt !== undefined && (patch.appliedAt ? dayOf(patch.appliedAt) : null) !== job.appliedOn) {
    changed.appliedAt = patch.appliedAt;
  }
  return changed;
}

const toPatch = ({ appliedAt, ...text }: z.infer<typeof PAYLOAD.edit>['patch']): JobPatch => ({
  ...text,
  ...(appliedAt !== undefined && { appliedAt: appliedAt === null ? null : new Date(appliedAt) }),
});

/**
 * Queues an edit of one job at the revision the agent read. A pending edit drawn from the same
 * revision is folded in, so a second call for another field doesn't drop the first.
 */
export function proposeEditJob(
  db: Db,
  id: string,
  expectedRevision: number,
  patch: JobPatch,
  source: ProposalSource,
): Promise<ProposeChangeOutcome> {
  return writeJobs(db, async (tx) => {
    const job = await readJob(tx, id);
    if (!job) return { ok: false, reason: 'not_found' };
    if (job.revision !== expectedRevision) return { ok: false, reason: 'stale', currentRevision: job.revision };
    if (!Object.keys(changedPatch(job, patch)).length) return { ok: false, reason: 'no_changes' };

    const waiting = await pendingFor(tx, id, 'edit');
    const earlier = waiting && PAYLOAD.edit.safeParse(waiting.payload).data;
    const sameBase = waiting?.expectedRevision === expectedRevision;
    const merged = changedPatch(job, { ...(earlier && sameBase ? toPatch(earlier.patch) : {}), ...patch });
    const { appliedAt, ...text } = merged;
    const payload = PAYLOAD.edit.parse({
      patch: { ...text, ...(appliedAt !== undefined && { appliedAt: appliedAt?.toISOString() ?? null }) },
      reason: source.reason || (sameBase ? earlier?.reason : undefined),
    });
    const before = snapshotFields.parse({
      ...Object.fromEntries(TEXT_FIELDS.filter((key) => key in text).map((key) => [key, job[key]])),
      ...(appliedAt !== undefined && { appliedOn: job.appliedOn }),
    });
    const same = sameBase && !!earlier && JSON.stringify(earlier) === JSON.stringify(payload);
    return enqueue(
      tx,
      { kind: 'edit', jobId: id, expectedRevision, payload, snapshot: before, tokenName: source.tokenName },
      waiting && { id: waiting.id, same },
    );
  });
}

/** Queues a soft delete of one job at the revision the agent read. */
export function proposeDeleteJob(db: Db, id: string, expectedRevision: number, source: ProposalSource): Promise<ProposeChangeOutcome> {
  return writeJobs(db, async (tx) => {
    const job = await readJob(tx, id);
    if (!job) return { ok: false, reason: 'not_found' };
    if (job.revision !== expectedRevision) return { ok: false, reason: 'stale', currentRevision: job.revision };
    const payload = PAYLOAD.delete.parse({ reason: source.reason || undefined });
    const waiting = await pendingFor(tx, id, 'delete');
    const same = waiting?.expectedRevision === expectedRevision &&
      PAYLOAD.delete.safeParse(waiting.payload).data?.reason === payload.reason;
    return enqueue(
      tx,
      {
        kind: 'delete', jobId: id, expectedRevision, payload,
        snapshot: { company: job.company, title: job.title }, tokenName: source.tokenName,
      },
      waiting && { id: waiting.id, same },
    );
  });
}

/**
 * Deletes the answered additions that carried an erased job's details. One accepted from now on links to
 * its job and goes with it; an older or dismissed one is recognised by its link, or its company and role.
 * Suggestions still waiting are the owner's to answer, so they stay.
 */
export async function deleteAdditionsOf(
  tx: Db,
  erased: { company: string; title: string; urlKey: string }[],
): Promise<void> {
  const answered = await tx
    .select({ id: mcpProposals.id, payload: mcpProposals.payload })
    .from(mcpProposals)
    .where(and(eq(mcpProposals.kind, 'add'), isNull(mcpProposals.jobId), ne(mcpProposals.status, 'pending')));
  const ids = answered.filter((row) => {
    const job = PAYLOAD.add.safeParse(row.payload).data?.job;
    return !!job && erased.some((gone) =>
      (!!gone.urlKey && !!job.url && urlKey(job.url) === gone.urlKey) ||
      (!!(gone.company || gone.title) && norm(job.company) === norm(gone.company) && norm(job.title) === norm(gone.title)));
  }).map((row) => row.id);
  if (ids.length) await tx.delete(mcpProposals).where(inArray(mcpProposals.id, ids));
}

export function pendingProposalCount(db: Db): Promise<number> {
  return db.$count(mcpProposals, pending);
}

export interface ProposalChange {
  label: string;
  /** Null for an addition, which replaces nothing. */
  before: string | null;
  after: string;
}

export interface PendingProposal {
  id: string;
  kind: ProposalKind;
  /** Set while the job is still on the board, so the card can link to it. */
  jobId: string | null;
  company: string;
  title: string;
  reason: string;
  tokenName: string;
  createdAt: Date;
  /** The job's current status, or the status an addition would give it. Null when unknown. */
  status: Status | null;
  /** The job's applied date, or the one an addition would give it. Null when none or unknown. */
  appliedAt: Date | null;
  /** Why it can't be accepted any more, if it can't. */
  problem: 'changed' | 'gone' | 'unreadable' | null;
  changes: ProposalChange[];
}

type ProposalRow = {
  kind: ProposalKind;
  payload: unknown;
  snapshot: unknown;
};

/** What a stored proposal would do, or undefined when the row no longer reads. */
function readProposal({ kind, payload, snapshot }: ProposalRow) {
  const changes: ProposalChange[] = [];
  const day = (value: string | null) => (value ? dayOf(new Date(value)) : 'none');
  if (kind === 'add') {
    const read = PAYLOAD.add.safeParse(payload);
    if (!read.success) return undefined;
    const { job, status, reason: why } = read.data;
    for (const key of ['location', 'url', 'notes'] as const) {
      if (job[key]) changes.push({ label: LABELS[key], before: null, after: job[key] });
    }
    changes.push({ label: 'Status', before: null, after: status });
    changes.push({ label: 'Date sent', before: null, after: day(job.appliedAt) });
    return {
      changes, reason: why, company: job.company, title: job.title,
      status, appliedAt: job.appliedAt ? new Date(job.appliedAt) : null,
    };
  }
  const before = snapshotFields.safeParse(snapshot);
  if (!before.success) return undefined;
  if (kind === 'delete') {
    const read = PAYLOAD.delete.safeParse(payload);
    return read.success ? { changes, reason: read.data.reason, ...before.data } : undefined;
  }
  const read = PAYLOAD.edit.safeParse(payload);
  if (!read.success) return undefined;
  const { patch } = read.data;
  for (const key of TEXT_FIELDS) {
    const after = patch[key];
    if (after !== undefined) changes.push({ label: LABELS[key], before: before.data[key] ?? '', after });
  }
  if (patch.appliedAt !== undefined) {
    changes.push({ label: 'Date sent', before: before.data.appliedOn ?? 'none', after: day(patch.appliedAt) });
  }
  return { changes, reason: read.data.reason };
}

/** The queue for Today, newest first, each checked against the job as it is now. */
export async function pendingProposals(db: Db): Promise<PendingProposal[]> {
  const rows = await db
    .select({
      id: mcpProposals.id,
      kind: mcpProposals.kind,
      jobId: mcpProposals.jobId,
      expectedRevision: mcpProposals.expectedRevision,
      payload: mcpProposals.payload,
      snapshot: mcpProposals.snapshot,
      tokenName: mcpProposals.tokenName,
      createdAt: mcpProposals.createdAt,
      company: jobs.company,
      title: jobs.title,
      status: jobs.status,
      appliedAt: jobs.appliedAt,
      revision: jobs.revision,
      deleted: sql<boolean>`${jobs.deletedAt} is not null`,
    })
    .from(mcpProposals)
    .leftJoin(jobs, eq(jobs.id, mcpProposals.jobId))
    .where(pending)
    .orderBy(desc(mcpProposals.createdAt), mcpProposals.id)
    .limit(MAX_PENDING_PROPOSALS);
  return rows.map((row) => {
    const said = readProposal(row);
    const gone = row.kind !== 'add' && (row.revision === null || row.deleted);
    const moved = row.kind !== 'add' && row.revision !== row.expectedRevision;
    const proposed = said && 'status' in said ? said : undefined;
    return {
      id: row.id,
      kind: row.kind,
      jobId: gone ? null : row.jobId,
      // The job's name as it is now; an addition carries its own.
      company: row.company ?? said?.company ?? '',
      title: row.title ?? said?.title ?? '',
      reason: said?.reason ?? '',
      tokenName: row.tokenName,
      createdAt: row.createdAt,
      status: row.kind === 'add' ? proposed?.status ?? null : row.status,
      appliedAt: row.kind === 'add' ? proposed?.appliedAt ?? null : row.appliedAt,
      problem: !said ? 'unreadable' : gone ? 'gone' : moved ? 'changed' : null,
      changes: said?.changes ?? [],
    };
  });
}

export type Refusal = 'handled' | 'stale' | 'gone' | 'duplicate' | 'unreadable';

export type AcceptOutcome =
  | { ok: true; id: string; kind: ProposalKind; jobId: string }
  | { ok: false; id: string; reason: Refusal };

type Applied = { jobId: string } | { refused: Refusal };

/** Writes one proposal through the same functions, and revision checks, a direct write uses. */
async function apply(
  tx: Db,
  row: { kind: ProposalKind; jobId: string | null; expectedRevision: number | null; payload: unknown },
): Promise<Applied> {
  if (row.kind === 'add') {
    const read = PAYLOAD.add.safeParse(row.payload);
    if (!read.success) return { refused: 'unreadable' };
    const { job, status } = read.data;
    const added = await createJob(tx, { ...job, appliedAt: job.appliedAt ? new Date(job.appliedAt) : null }, status);
    return added.existed ? { refused: 'duplicate' } : { jobId: added.id };
  }
  const { jobId, expectedRevision } = row;
  if (jobId === null || expectedRevision === null) return { refused: 'unreadable' };
  let outcome;
  if (row.kind === 'edit') {
    const read = PAYLOAD.edit.safeParse(row.payload);
    if (!read.success) return { refused: 'unreadable' };
    outcome = await editJob(tx, jobId, expectedRevision, toPatch(read.data.patch));
  } else {
    outcome = await softDeleteJob(tx, jobId, expectedRevision);
  }
  if (outcome.ok) return { jobId };
  return { refused: outcome.reason === 'stale' ? 'stale' : 'gone' };
}

/** Applies one pending proposal and marks it, or neither. A refused one stays pending. */
function acceptIn(tx: Db, id: string): Promise<AcceptOutcome> {
  return writeJobs(tx, async (inner) => {
    const [row] = await inner
      .select({
        kind: mcpProposals.kind,
        jobId: mcpProposals.jobId,
        expectedRevision: mcpProposals.expectedRevision,
        payload: mcpProposals.payload,
      })
      .from(mcpProposals)
      .where(and(eq(mcpProposals.id, id), pending))
      .for('update');
    if (!row) return { ok: false, id, reason: 'handled' };
    const result = await apply(inner, row);
    if ('refused' in result) return { ok: false, id, reason: result.refused };
    // An addition gets its job's id, so erasing that job takes the suggestion with it.
    await inner
      .update(mcpProposals)
      .set({ status: 'accepted', jobId: result.jobId, resolvedAt: sql`now()` })
      .where(eq(mcpProposals.id, id));
    await notify(inner, CHANNEL.changed);
    return { ok: true, id, kind: row.kind, jobId: result.jobId };
  });
}

export function acceptProposal(db: Db, id: string): Promise<AcceptOutcome> {
  return writeJobs(db, (tx) => acceptIn(tx, id));
}

/** Accepts several in one transaction, oldest first. One that can't apply is skipped and stays pending. */
export function acceptProposals(db: Db, ids: string[]): Promise<AcceptOutcome[]> {
  return writeJobs(db, async (tx) => {
    const rows = await tx
      .select({ id: mcpProposals.id })
      .from(mcpProposals)
      .where(inArray(mcpProposals.id, ids))
      .orderBy(mcpProposals.createdAt, mcpProposals.id);
    const known = new Set(rows.map((row) => row.id));
    const outcomes: AcceptOutcome[] = [];
    for (const id of [...known, ...ids.filter((id) => !known.has(id))]) outcomes.push(await acceptIn(tx, id));
    return outcomes;
  });
}

/** Dismisses pending proposals without touching any job. Returns the ones that were still pending. */
export function dismissProposals(db: Db, ids: string[]): Promise<string[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(mcpProposals)
      .set({ status: 'dismissed', resolvedAt: sql`now()` })
      .where(and(inArray(mcpProposals.id, ids), pending))
      .returning({ id: mcpProposals.id });
    if (rows.length) await notify(tx, CHANNEL.changed);
    return rows.map((row) => row.id);
  });
}

export async function dismissProposal(db: Db, id: string): Promise<boolean> {
  return (await dismissProposals(db, [id])).length > 0;
}
