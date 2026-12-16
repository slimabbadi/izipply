import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { acceptReplies, addFoundGroups, deleteJobs, ignoreEmails, moveJobs, restoreIgnored, restoreJobs, revertMoves, undoAcceptedReplies, undoAddedFound } from '@/lib/bulk';
import { acceptEmail, foundApplications, pendingEmails } from '@/lib/emails';
import { deleteJob, getJob, listJobs, setStatus } from '@/lib/jobs';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { dataSuite } from '../fixtures/data';

const { db, add } = dataSuite();

describe('bulk actions', () => {
  const mail = (id: string, over: Partial<typeof schema.emails.$inferInsert> = {}) =>
    db.insert(schema.emails).values({
      id, from: 'HR <jobs@example.com>', subject: id, excerpt: '', receivedAt: new Date('2026-12-01'),
      kind: 'interview', phrase: '', judgedBy: '', reason: '', state: 'pending', ...over,
    });
  const statusOf = async (id: string) => (await getJob(db, id))!.job.status;
  const jobIds = async () => (await listJobs(db)).map((j) => j.id).sort();

  it('moves jobs together, skips the ones already there, and syncs each change', async () => {
    const [a, b, c] = [await add('A'), await add('B'), await add('C', 'Dev', 'saved')];
    const cursor = (await pullChanges(db, 0)).cursor;
    const { moved } = await moveJobs(db, [a, b, c, 'gone'], 'interviewing');
    expect(moved.map((m) => [m.id, m.from]).sort()).toEqual([[a, 'applied'], [b, 'applied'], [c, 'saved']].sort());
    expect(await Promise.all([a, b, c].map(statusOf))).toEqual(['interviewing', 'interviewing', 'interviewing']);
    expect((await moveJobs(db, [a, b], 'interviewing')).moved).toEqual([]);
    const pulled = (await pullChanges(db, cursor)).changes;
    expect(pulled.map((ch) => ch.kind === 'upsert' && ch.job.status)).toEqual(['interviewing', 'interviewing', 'interviewing']);
  });

  it('leaves a job that was deleted since the page was drawn', async () => {
    const [a, b] = [await add('A'), await add('B')];
    await deleteJob(db, b);
    expect((await moveJobs(db, [a, b], 'rejected')).moved.map((m) => m.id)).toEqual([a]);
    expect(await deleteJobs(db, [a, b])).toEqual({ deleted: [a] });
  });

  it('undoes a move by taking its timeline entry back, and skips a job moved again and back since', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const before = (await getJob(db, a))!;
    const { moved } = await moveJobs(db, [a, b], 'saved');
    expect((await getJob(db, a))!.events).toContainEqual(
      expect.objectContaining({ id: moved.find((move) => move.id === a)!.eventId, status: 'saved' }),
    );
    expect((await getJob(db, a))!.job.appliedAt).toBeNull();

    // b left saved and came back to it: its destination matches the bulk move, but its timeline moved on.
    await setStatus(db, b, 'offer');
    await setStatus(db, b, 'saved');
    const bMovedOn = (await getJob(db, b))!;

    expect(await revertMoves(db, moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, a))!.job).toMatchObject({ status: 'applied', appliedAt: before.job.appliedAt });
    expect((await getJob(db, a))!.events).toEqual(before.events);
    // b's newer move is kept, not overwritten by an undo of the older bulk change.
    expect((await getJob(db, b))!.job).toMatchObject({ status: 'saved', appliedAt: null });
    expect((await getJob(db, b))!.events).toEqual(bMovedOn.events);
  });

  it('sends the undone timeline entry away, and a stale push cannot bring it back', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const sent = (await getJob(db, b))!.job.appliedAt;
    const pulledBefore = await pullChanges(db, 0);
    const { moved: movedA } = await moveJobs(db, [a], 'interviewing');
    const { moved: movedB } = await moveJobs(db, [b], 'saved');
    const afterMove = await pullChanges(db, pulledBefore.cursor);
    const stale = (id: string) => {
      const change = afterMove.changes.find((item) => item.kind === 'upsert' && item.job.id === id);
      if (change?.kind !== 'upsert') throw new Error('Expected the moved job in the pull.');
      return change.job;
    };
    expect(stale(a)).toMatchObject({ status: 'interviewing' });
    expect(stale(b)).toMatchObject({ status: 'saved' });

    // One job goes back to applied, the other back through saved, which also restores its date sent.
    expect(await revertMoves(db, [...movedA, ...movedB])).toEqual({ reverted: 2 });
    const afterUndo = await pullChanges(db, afterMove.cursor);
    const undone = (id: string) => {
      const change = afterUndo.changes.find((item) => item.kind === 'upsert' && item.job.id === id);
      if (change?.kind !== 'upsert') throw new Error('Expected the undone job in the pull.');
      return change.job;
    };
    expect(undone(a)).toMatchObject({ status: 'applied', history: [expect.objectContaining({ status: 'applied' })] });
    expect(undone(b)).toMatchObject({ status: 'applied', appliedAt: sent?.getTime(), history: [expect.objectContaining({ status: 'applied' })] });

    // Devices that sent before they pulled the undo still carry the undone events and the old statuses.
    const [liveA, liveB] = await Promise.all([a, b].map(async (id) =>
      (await db.select({ updatedAt: schema.jobs.updatedAt }).from(schema.jobs).where(eq(schema.jobs.id, id)))[0]!));
    const retryA = await mutateJob(db, {
      kind: 'upsert',
      job: { ...stale(a), updatedAt: liveA.updatedAt.getTime() + 60_000 },
    });
    const retryB = await mutateJob(db, {
      kind: 'upsert',
      job: { ...stale(b), updatedAt: liveB.updatedAt.getTime() + 60_000 },
    });

    expect(retryA).toMatchObject({ kind: 'upsert', job: { status: 'applied' } });
    expect(retryB).toMatchObject({ kind: 'upsert', job: { status: 'applied', appliedAt: sent?.getTime() } });
    expect((await getJob(db, a))!).toMatchObject({ job: { status: 'applied' }, events: [expect.objectContaining({ status: 'applied' })] });
    expect((await getJob(db, b))!).toMatchObject({
      job: { status: 'applied', appliedAt: sent },
      events: [expect.objectContaining({ status: 'applied' })],
    });
  });

  it('lets a job be applied again on the same day after that move was undone', async () => {
    const id = await add('Same Day Co', 'Dev', 'saved');
    const pulledBefore = await pullChanges(db, 0);
    const { moved } = await moveJobs(db, [id], 'applied');
    const movedAt = (await getJob(db, id))!.events.find((event) => event.id === moved[0]!.eventId)!.at;
    expect(await revertMoves(db, moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, id))!).toMatchObject({ job: { status: 'saved', appliedAt: null } });
    const [saved] = (await pullChanges(db, pulledBefore.cursor)).changes;
    if (saved?.kind !== 'upsert') throw new Error('Expected the undone job in the pull.');
    const later = new Date(movedAt.getTime() + 1_000);
    const [live] = await db.select({ updatedAt: schema.jobs.updatedAt }).from(schema.jobs).where(eq(schema.jobs.id, id));

    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...saved.job,
        status: 'applied',
        appliedAt: later.getTime(),
        updatedAt: live!.updatedAt.getTime() + 60_000,
        history: [...saved.job.history, { status: 'applied', at: later.getTime() }],
      },
    });

    expect((await getJob(db, id))!).toMatchObject({
      job: { status: 'applied', appliedAt: later },
      events: [expect.objectContaining({ status: 'saved' }), expect.objectContaining({ status: 'applied', at: later })],
    });
  });

  it('deletes jobs, tells the extension, and brings them back when undone', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const cursor = (await pullChanges(db, 0)).cursor;
    expect((await deleteJobs(db, [a, b, a])).deleted.sort()).toEqual([a, b].sort());
    expect(await listJobs(db)).toEqual([]);
    expect((await pullChanges(db, cursor)).changes.map((c) => c.kind)).toEqual(['delete', 'delete']);

    const back = (await pullChanges(db, 0)).cursor;
    expect((await restoreJobs(db, [a, b, 'unknown'])).restored.sort()).toEqual([a, b].sort());
    expect(await jobIds()).toEqual([a, b].sort());
    expect((await pullChanges(db, back)).changes.map((c) => c.kind)).toEqual(['upsert', 'upsert']);
  });

  it('does not restore a job that was added again in the meantime', async () => {
    const a = await add('A');
    await deleteJobs(db, [a]);
    const again = await add('A');
    expect(await restoreJobs(db, [a])).toEqual({ restored: [] });
    expect(await jobIds()).toEqual([again]);
  });

  it('files replies under the jobs chosen, applies the statuses chosen, and undoes both', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const original = (await getJob(db, a))!;
    await mail('m1', { jobId: a, receivedAt: new Date('2026-12-01') });
    await mail('m2', { jobId: a, kind: 'offer', receivedAt: new Date('2026-12-02') });
    await mail('m3', { jobId: b });
    const result = await acceptReplies(db, [
      { emailId: 'm2', jobId: a, status: 'offer' },
      { emailId: 'm1', jobId: a, status: 'interviewing' },
      { emailId: 'm3', jobId: b, status: null },
    ]);
    expect(result.skipped).toBe(0);
    expect(await pendingEmails(db)).toEqual([]);
    // The newest reply decides where the job ends up.
    expect(await statusOf(a)).toBe('offer');
    expect(await statusOf(b)).toBe('applied');
    expect(result.accepted.map((r) => r.emailId)).toEqual(['m1', 'm3', 'm2']);

    expect(await undoAcceptedReplies(db, result.accepted)).toEqual({ restored: 3 });
    expect(await statusOf(a)).toBe('applied');
    expect((await getJob(db, a))!.job).toMatchObject({ appliedAt: original.job.appliedAt });
    expect((await getJob(db, a))!.events).toEqual(original.events);
    expect((await pendingEmails(db)).map((e) => e.id).sort()).toEqual(['m1', 'm2', 'm3']);
  });

  it('dates a confirmed reply in bulk by when it arrived', async () => {
    const a = await add('A');
    await mail('m1', { jobId: a, kind: 'rejected', receivedAt: new Date('2026-11-20T09:00:00Z') });
    await acceptReplies(db, [{ emailId: 'm1', jobId: a, status: 'rejected' }]);
    expect((await getJob(db, a))!.events).toContainEqual(
      expect.objectContaining({ status: 'rejected', at: new Date('2026-11-20T09:00:00Z') }),
    );
  });

  it('skips replies already decided, and replies for a job deleted since', async () => {
    const [a, b] = [await add('A'), await add('B')];
    await mail('m1', { jobId: a });
    await mail('m2', { jobId: b });
    await mail('m3', { jobId: a });
    await acceptEmail(db, 'm1', a, null);
    await deleteJob(db, b);
    const result = await acceptReplies(db, [
      { emailId: 'm1', jobId: a, status: 'rejected' },
      { emailId: 'm2', jobId: b, status: 'rejected' },
      { emailId: 'm3', jobId: a, status: 'rejected' },
    ]);
    expect(result.accepted.map((r) => r.emailId)).toEqual(['m3']);
    expect(result.skipped).toBe(2);
    expect(await statusOf(a)).toBe('rejected');
  });

  it('does not undo a reply whose job moved on after it was filed', async () => {
    const a = await add('A');
    await mail('m1', { jobId: a });
    const { accepted } = await acceptReplies(db, [{ emailId: 'm1', jobId: a, status: 'interviewing' }]);
    await setStatus(db, a, 'offer');
    expect(await undoAcceptedReplies(db, accepted)).toEqual({ restored: 1 });
    expect(await statusOf(a)).toBe('offer');
    expect((await pendingEmails(db)).map((e) => e.id)).toEqual(['m1']);
  });

  it('ignores only the emails still waiting, and puts them back', async () => {
    await mail('p1');
    await mail('p2');
    await mail('f1', { state: 'found', company: 'Initech' });
    await mail('done', { state: 'accepted' });
    expect((await ignoreEmails(db, ['p1', 'p2', 'f1', 'done', 'nope'], 'pending')).ignored.sort()).toEqual(['p1', 'p2']);
    expect(await pendingEmails(db)).toEqual([]);
    expect(await foundApplications(db)).toHaveLength(1);
    expect(await restoreIgnored(db, ['p1', 'f1'], 'pending')).toEqual({ restored: 1 });
    expect((await pendingEmails(db)).map((e) => e.id)).toEqual(['p1']);
  });

  it('adds found applications as jobs at their latest stage, and removes them again on undo', async () => {
    await mail('i1', { state: 'found', company: 'Initech', kind: 'received', receivedAt: new Date('2026-11-01') });
    await mail('i2', { state: 'found', company: 'Initech', kind: 'rejected', receivedAt: new Date('2026-11-20') });
    await mail('h1', { state: 'found', company: 'Hooli', kind: 'interview' });
    const groups = (await foundApplications(db)).map((g) => ({ ids: g.ids, company: g.company, role: 'Developer' }));
    const { added, skipped } = await addFoundGroups(db, [...groups, { ids: ['gone'], company: 'Nobody', role: '' }]);
    expect(skipped).toBe(1);
    expect(added).toHaveLength(2);
    expect(await foundApplications(db)).toEqual([]);
    const jobs = await listJobs(db);
    expect(jobs.map((j) => [j.company, j.status]).sort()).toEqual([['Hooli', 'interviewing'], ['Initech', 'rejected']]);

    expect(await undoAddedFound(db, added)).toEqual({ restored: 2 });
    expect(await listJobs(db)).toEqual([]);
    expect((await foundApplications(db)).map((g) => g.company).sort()).toEqual(['Hooli', 'Initech']);
  });

  it('keeps a job on undo when it was on the board already, or got a reply since', async () => {
    const existing = await add('Initech', 'Developer');
    await mail('i1', { state: 'found', company: 'Initech', kind: 'received' });
    const first = await addFoundGroups(db, [{ ids: ['i1'], company: 'Initech', role: 'Developer' }]);
    expect(first.added[0]).toMatchObject({ jobId: existing, created: false });
    await undoAddedFound(db, first.added);
    expect(await jobIds()).toEqual([existing]);

    await mail('h1', { state: 'found', company: 'Hooli', kind: 'received' });
    const second = await addFoundGroups(db, [{ ids: ['h1'], company: 'Hooli', role: '' }]);
    await mail('h2', { jobId: second.added[0].jobId, state: 'accepted' });
    await undoAddedFound(db, second.added);
    expect(await jobIds()).toContain(second.added[0].jobId);
  });

  it('does not move a job back when an older application’s rejection is added', async () => {
    const existing = await add('Kake', 'Developer');
    await setStatus(db, existing, 'offer', new Date('2026-11-10'));
    await mail('old', { state: 'found', company: 'Kake', role: 'Developer', kind: 'rejected', receivedAt: new Date('2026-09-05') });

    const result = await addFoundGroups(db, [{ ids: ['old'], company: 'Kake', role: 'Developer' }]);

    expect(result.added).toMatchObject([{ jobId: existing, created: false }]);
    expect(await statusOf(existing)).toBe('offer');
    expect((await getJob(db, existing))!.events.some((event) => event.status === 'rejected')).toBe(false);
  });

  it('announces each change to open pages', async ({ onTestFinished }) => {
    const heard: string[] = [];
    const stop = await db.$client.listen('jobfill_changed', () => heard.push('changed'));
    onTestFinished(() => stop());
    const a = await add('A');
    heard.length = 0;
    await mail('p1');
    await ignoreEmails(db, ['p1'], 'pending');
    await moveJobs(db, [a], 'offer');
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(2));
  });
});
