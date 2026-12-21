import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '@/lib/db/schema';
import { testDatabase } from './fixtures/database';
import { addJob, getJob, listJobs, setStatus } from '@/lib/jobs';

// The boundaries are mocked (who is signed in, Next's cache); the database and the actions are real.
const requireOwner = vi.hoisted(() => vi.fn());
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const actions = await import('@/lib/bulk-actions');

const blank = { company: '', title: 'Developer', location: '', url: '', notes: '', appliedAt: null };
const statuses = async () => Object.fromEntries((await listJobs(db)).map((j) => [j.company, j.status]));

beforeEach(() => {
  requireOwner.mockReset();
  requireOwner.mockResolvedValue(undefined);
});

describe('bulk actions are owner-only and validate what they are sent', () => {
  const jobIds = async (...companies: string[]) =>
    Promise.all(companies.map(async (company) => (await addJob(db, { ...blank, company }, 'applied')).id));

  it('stops a stranger before anything changes', async () => {
    const [a] = await jobIds('A');
    requireOwner.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(actions.bulkMoveJobsAction([a], 'offer')).rejects.toThrow('NEXT_REDIRECT');
    await expect(actions.bulkDeleteJobsAction([a])).rejects.toThrow('NEXT_REDIRECT');
    await expect(actions.bulkIgnoreEmailsAction([a], 'pending')).rejects.toThrow('NEXT_REDIRECT');
    await expect(actions.bulkMarkNoResponseAction([a])).rejects.toThrow('NEXT_REDIRECT');
    await expect(actions.bulkReopenNoResponseAction([a])).rejects.toThrow('NEXT_REDIRECT');
    await expect(actions.bulkUndoNoResponseAction([{ id: a, at: 1 }])).rejects.toThrow('NEXT_REDIRECT');
    expect(await statuses()).toEqual({ A: 'applied' });
  });

  it('counts a job once when its id is sent twice', async () => {
    const [a, b] = await jobIds('A', 'B');
    const { moved } = await actions.bulkMoveJobsAction([a, b, a], 'offer');
    expect(moved).toHaveLength(2);
    expect(await statuses()).toEqual({ A: 'offer', B: 'offer' });
  });

  it('moves to rejected dated or undated as chosen, and ignores undated for a non-response target', async () => {
    const [today, undated, withdrawn, interviewing] = await jobIds('Today Co', 'Undated Co', 'Withdrawn Co', 'Interview Co');
    await actions.bulkMoveJobsAction([today], 'rejected', false);
    await actions.bulkMoveJobsAction([undated], 'rejected', true);
    // Withdrawn is not a response status, so the flag is ignored.
    await actions.bulkMoveJobsAction([withdrawn], 'withdrawn', true);
    // Interviewing is a response status, so an explicit flag is kept.
    await actions.bulkMoveJobsAction([interviewing], 'interviewing', true);

    const eventOf = async (id: string, status: string) =>
      (await getJob(db, id))!.events.find((event) => event.status === status)!;
    expect(await eventOf(today, 'rejected')).toMatchObject({ undated: false });
    expect(await eventOf(undated, 'rejected')).toMatchObject({ undated: true });
    expect(await eventOf(withdrawn, 'withdrawn')).toMatchObject({ undated: false });
    expect(await eventOf(interviewing, 'interviewing')).toMatchObject({ undated: true });
  });

  it('undoes a bulk move through its action, restoring the timeline and leaving a changed job alone', async () => {
    const [a, b] = await jobIds('A', 'B');
    const before = (await getJob(db, a))!.events;
    const { moved } = await actions.bulkMoveJobsAction([a, b], 'interviewing');
    await setStatus(db, b, 'offer');
    await setStatus(db, b, 'interviewing');
    const bMovedOn = (await getJob(db, b))!;

    expect(await actions.bulkRevertMovesAction(moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, a))!).toMatchObject({ job: { status: 'applied' }, events: before });
    expect((await getJob(db, b))!).toMatchObject({ job: { status: 'interviewing' }, events: bMovedOn.events });
  });

  it('refuses an empty list, too many ids, and an unknown status without changing anything', async () => {
    const [a] = await jobIds('A');
    const many = Array.from({ length: 501 }, (_, i) => `job-${i}`);
    await expect(actions.bulkMoveJobsAction([], 'offer')).rejects.toThrow();
    await expect(actions.bulkMoveJobsAction([a, ...many], 'offer')).rejects.toThrow();
    await expect(actions.bulkMoveJobsAction([a], 'archived')).rejects.toThrow();
    expect(await statuses()).toEqual({ A: 'applied' });
  });

  it('refuses a list state it does not know', async () => {
    await expect(actions.bulkIgnoreEmailsAction(['m1'], 'accepted')).rejects.toThrow();
  });

  it('needs a company to add a found application', async () => {
    await expect(actions.bulkAddFoundAction([{ ids: ['e1'], company: '  ', role: '' }])).rejects.toThrow();
  });

  it('marks waiting jobs as no response, reopens them, and undoes only its own closure', async () => {
    const [a, b] = await jobIds('A', 'B');
    await actions.bulkMoveJobsAction([b], 'interviewing');

    const { changed } = await actions.bulkMarkNoResponseAction([a, b, a]);
    expect(changed).toEqual([{ id: a, at: expect.any(Number) }]);
    expect((await getJob(db, a))!.job).toMatchObject({ status: 'applied', noResponseAt: new Date(changed[0]!.at) });

    const { reopened } = await actions.bulkReopenNoResponseAction([a]);
    expect(reopened).toEqual([a]);
    expect((await getJob(db, a))!.job.noResponseAt).toBeNull();

    const second = await actions.bulkMarkNoResponseAction([a]);
    await actions.bulkMoveJobsAction([a], 'offer');
    expect(await actions.bulkUndoNoResponseAction(second.changed)).toEqual({ reverted: 0 });
    expect((await getJob(db, a))!.job).toMatchObject({ status: 'offer', noResponseAt: null });

    await expect(actions.bulkUndoNoResponseAction([{ id: a, at: -1 }])).rejects.toThrow();
  });

  it('accepts a pending reply and its suggested status in one action, and undo restores both without overwriting a later edit', async () => {
    const [a] = await jobIds('Reply Co');
    await db.insert(schema.emails).values({
      id: 'm-reply', jobId: a, from: 'HR <hr@example.test>', subject: 'Update', excerpt: '',
      receivedAt: new Date('2026-12-02T10:00:00Z'), kind: 'rejected', phrase: '', state: 'pending',
    });

    const { accepted, skipped } = await actions.bulkAcceptRepliesAction([
      { emailId: 'm-reply', jobId: a, status: 'rejected' },
    ]);
    expect(skipped).toBe(0);
    expect(accepted).toEqual([expect.objectContaining({ emailId: 'm-reply', jobId: a })]);
    expect(await statuses()).toEqual({ 'Reply Co': 'rejected' });
    expect(await db.select({ state: schema.emails.state, jobId: schema.emails.jobId }).from(schema.emails))
      .toEqual([{ state: 'accepted', jobId: a }]);

    expect(await actions.bulkUndoAcceptedRepliesAction(accepted)).toEqual({ restored: 1 });
    expect(await statuses()).toEqual({ 'Reply Co': 'applied' });
    expect(await db.select({ state: schema.emails.state, jobId: schema.emails.jobId }).from(schema.emails))
      .toEqual([{ state: 'pending', jobId: a }]);

    const again = await actions.bulkAcceptRepliesAction([
      { emailId: 'm-reply', jobId: a, status: 'rejected' },
    ]);
    await setStatus(db, a, 'offer');
    expect(await actions.bulkUndoAcceptedRepliesAction(again.accepted)).toEqual({ restored: 1 });
    expect(await statuses()).toEqual({ 'Reply Co': 'offer' });
  });
});
