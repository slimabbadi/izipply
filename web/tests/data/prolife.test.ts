import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { jobs, prolifeRecords, statusEvents } from '@/lib/db/schema';
import { exportJobs, exportJson } from '@/lib/export';
import { addJob, deleteJob, setStatus, undoStatusChange } from '@/lib/jobs';
import { restoreJobs } from '@/lib/bulk';
import { decide, standings, type Decision } from '@/lib/prolife/decide';
import { readManifest } from '@/lib/prolife/evidence';
import { purgeJobs } from '@/lib/purge-jobs';
import { pullChanges } from '@/lib/sync-jobs';
import { BATCH, manifest, sent, SENT_AT } from '../fixtures/prolife';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

const record = (change: Record<string, unknown> = {}, issue = 401) => ({
  source: `77#${issue}`, evidence: readManifest(JSON.stringify(manifest(issue, change)), issue, BATCH),
});
type Known = ReturnType<typeof record>;
const choose = (known: Known, decision: Decision) => decide(db, known, known.evidence.digest, decision);
const standing = async (known: Known) => (await standings(db, [known])).get(known.source)!;
const job = async (id: string) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;
const events = (id: string) => db.select({ status: statusEvents.status, at: statusEvents.at }).from(statusEvents).where(eq(statusEvents.jobId, id));
const STALE = { state: 'stale' };
const plain: Decision = { kind: 'add', seen: [] };

/** Adds the record and returns the new job's id. */
async function accept(known: Known): Promise<string> {
  const outcome = await choose(known, plain);
  if (outcome.state !== 'done' || !outcome.jobId) throw new Error('The record was not added');
  return outcome.jobId;
}

describe('ProLife decisions', () => {
  it('saves an unsent application without any applied date or event', async () => {
    const id = await accept(record());
    expect(await job(id)).toMatchObject({ company: 'Paper Kestrel', title: 'Designer', status: 'saved', appliedAt: null, arrangement: 'on-site', notes: '' });
    expect((await events(id)).map((event) => event.status)).toEqual(['saved']);
  });

  it('adds a confirmed application once, dated when it was sent, however often it is accepted', async () => {
    const known = record(sent);
    const outcomes = await Promise.all([choose(known, plain), choose(known, plain)]);
    expect(outcomes.map((outcome) => outcome.state).sort()).toEqual(['done', 'stale']);
    const [only, ...others] = await db.select().from(jobs);
    expect(others).toEqual([]);
    expect(only).toMatchObject({ status: 'applied', appliedAt: new Date(SENT_AT) });
    expect(await events(only!.id)).toEqual([{ status: 'applied', at: new Date(SENT_AT) }]);
  });

  it('moves a saved job to applied only on its own decision, and never replays it after an undo', async () => {
    const id = await accept(record());
    const known = record(sent);
    expect((await job(id)).status).toBe('saved');
    expect(await standing(known)).toMatchObject({ kind: 'linked', canApply: true });
    // Saved well before it was sent, as on a real board, so the undo below is the newest change.
    await db.update(statusEvents).set({ at: new Date('2026-12-01T08:00:00Z') });
    expect(await choose(known, { kind: 'apply' })).toEqual({ state: 'done', jobId: id });
    expect(await job(id)).toMatchObject({ status: 'applied', appliedAt: new Date(SENT_AT) });

    expect(await undoStatusChange(db, id, 'applied')).toBe('saved');
    expect(await standing(known)).toMatchObject({ kind: 'linked', canApply: false });
    expect(await choose(known, { kind: 'apply' })).toEqual(STALE);
    expect((await job(id)).status).toBe('saved');
  });

  it('refuses a decision made before the evidence or the job moved on', async () => {
    const id = await accept(record());
    const known = record(sent);
    expect(await decide(db, known, record().evidence.digest, { kind: 'apply' })).toEqual(STALE);
    await setStatus(db, id, 'rejected', new Date('2026-12-20T10:00:00Z'));
    const before = await job(id);
    expect(await choose(known, { kind: 'apply' })).toEqual(STALE);
    expect(await job(id)).toEqual(before);
  });

  it('shows a job with the same company and role and never merges into it', async () => {
    const existing = await add('Paper Kestrel', 'Designer');
    const known = record(sent, 402);
    expect(await standing(known)).toMatchObject({ kind: 'new', matches: [{ id: existing, sameLink: false, trashed: false, taken: false }] });
    expect(await choose(known, plain)).toEqual(STALE);
    expect(await db.$count(jobs)).toBe(1);
    expect(await choose(known, { kind: 'add', seen: [existing] })).toMatchObject({ state: 'done' });
    expect(await db.$count(jobs)).toBe(2);
  });

  it('links without changing the job, and gives a job to one record only', async () => {
    const existing = await add('Paper Kestrel', 'Designer', 'saved');
    const before = await job(existing);
    expect(await choose(record(sent), { kind: 'link', jobId: existing })).toEqual({ state: 'done', jobId: existing });
    expect(await job(existing)).toEqual(before);
    expect(await standing(record(sent))).toMatchObject({ kind: 'linked', canApply: true });
    expect(await choose(record({}, 402), { kind: 'link', jobId: existing })).toEqual(STALE);
    expect(await choose(record({}, 403), { kind: 'link', jobId: await add('Unrelated') })).toEqual(STALE);
  });

  it('never adds the same posting twice, and rolls the attempt back', async () => {
    const { id } = await addJob(db, { ...blank, company: 'Other name', title: 'Other role', url: 'https://jobs.example/401' }, 'saved');
    expect(await choose(record(sent), { kind: 'add', seen: [id] })).toEqual(STALE);
    expect(await db.$count(jobs)).toBe(1);
    expect(await db.$count(prolifeRecords)).toBe(0);
  });

  it('keeps a dismissal until the evidence changes, and can take it back', async () => {
    await choose(record(), { kind: 'dismiss' });
    expect(await standing(record({ preparation: 'questions' }))).toEqual({ kind: 'dismissed' });
    expect(await standing(record(sent))).toMatchObject({ kind: 'new' });
    expect(await choose(record(), { kind: 'reset' })).toEqual({ state: 'done', jobId: null });
    expect(await standing(record())).toMatchObject({ kind: 'new' });
  });

  it('does not offer a trashed job again until the owner restores it', async () => {
    const id = await accept(record());
    await deleteJob(db, id);
    expect(await standing(record(sent))).toEqual({ kind: 'trashed' });
    for (const decision of [plain, { kind: 'apply' }, { kind: 'reset' }, { kind: 'dismiss' }] as Decision[]) {
      expect(await choose(record(sent), decision)).toEqual(STALE);
    }
    await restoreJobs(db, [id]);
    expect(await standing(record(sent))).toMatchObject({ kind: 'linked', canApply: true });
  });

  it('keeps only an opaque key for an erased job, and never brings the job back', async () => {
    const id = await accept(record(sent));
    await deleteJob(db, id);
    expect(await purgeJobs(db, [id])).toBe(1);
    expect(await db.select({ source: prolifeRecords.source, jobId: prolifeRecords.jobId, evidence: prolifeRecords.evidence }).from(prolifeRecords))
      .toEqual([{ source: '77#401', jobId: id, evidence: '' }]);
    expect(await standing(record(sent))).toEqual({ kind: 'erased' });
    expect(await choose(record(sent), plain)).toEqual(STALE);
    expect(await choose(record(sent), { kind: 'reset' })).toEqual(STALE);
    expect(await db.$count(jobs)).toBe(1);
  });

  it('keeps the record’s identity and evidence out of sync and exports', async () => {
    const known = record(sent);
    await accept(known);
    const out = JSON.stringify(await pullChanges(db, 0)) + exportJson(await exportJobs(db), new Date());
    expect(out).toContain('Paper Kestrel');
    for (const secret of [known.source, known.evidence.digest, sent.submission.resumeCommit, sent.submission.resumeSha256]) {
      expect(out).not.toContain(secret);
    }
  });

  it('reads the board twice for a whole batch, not once per application', async () => {
    queries.length = 0;
    await standings(db, [record(), record({}, 402), record({}, 403)]);
    expect(queries).toHaveLength(2);
  });
});
