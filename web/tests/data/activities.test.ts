import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { deleteJob, getJob, setStatus } from '@/lib/jobs';
import { activityInput, addActivity, checkKindTime, completeActivity, deleteActivity, dueActivities, listJobActivities, reopenActivity, updateActivity, type ActivityInput } from '@/lib/activities';
import { dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('scheduled activities', () => {
  // December in Europe/Berlin, so `now` is the 12th of December in the owner's calendar.
  const now = new Date('2026-12-12T10:00:00Z');
  const item = (day: string, over: Partial<ActivityInput> = {}): ActivityInput =>
    ({ kind: 'follow-up', day, time: null, notes: '', ...over });

  it('loads Today’s schedule in one narrow query, without deleted or closed jobs', async () => {
    const live = await add('Acme');
    const closed = await add('Closed Co');
    const gone = await add('Gone Co');
    await setStatus(db, closed, 'rejected');
    await deleteJob(db, gone);
    await addActivity(db, live, item('2026-12-12', { notes: 'Ask for feedback' }));
    await addActivity(db, live, item('2026-12-15', { kind: 'interview', time: '14:30' }));
    await addActivity(db, closed, item('2026-12-13', { kind: 'deadline' }));
    await addActivity(db, gone, item('2026-12-12'));
    queries.length = 0;

    const due = await dueActivities(db, now);
    expect(due.map((a) => [a.company, a.day, a.kind])).toEqual([
      ['Acme', '2026-12-12', 'follow-up'],
      ['Acme', '2026-12-15', 'interview'],
    ]);
    expect(due[0]).toMatchObject({ notes: 'Ask for feedback', time: null, title: 'Developer' });
    expect(due[1]).toMatchObject({ time: '14:30' });
    expect(queries).toHaveLength(1);
    // Only what Today draws: the query filters on job columns but never reads them.
    const selected = queries[0].slice(0, queries[0].indexOf(' from '));
    expect(selected).not.toMatch(/completed_at|updated_at|created_at|location|url_key|applied_at|"jobs"\."notes"|"jobs"\."status"/);
  });

  it('keeps every overdue item, today and seven days ahead, and nothing later', async () => {
    const id = await add('Acme');
    for (const day of ['2026-12-05', '2026-12-12', '2026-12-18', '2026-12-19', '2026-12-20']) {
      await addActivity(db, id, item(day));
    }
    const due = await dueActivities(db, now);
    expect(due.map((a) => a.day)).toEqual(['2026-12-05', '2026-12-12', '2026-12-18', '2026-12-19']);
  });

  it('lists a job’s whole schedule in one query, open items first, soonest first', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-18', { kind: 'deadline' }));
    await addActivity(db, id, item('2026-12-12'));
    await addActivity(db, id, item('2026-12-15', { kind: 'interview', time: '10:00' }));
    const [done] = await listJobActivities(db, id);
    await completeActivity(db, done.id);
    queries.length = 0;

    const items = await listJobActivities(db, id);
    expect(queries).toHaveLength(1);
    expect(items.map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['interview', '2026-12-15', false],
      ['deadline', '2026-12-18', false],
      ['follow-up', '2026-12-12', true],
    ]);
  });

  it('never touches the job’s status, whatever the owner schedules', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const before = await db.$count(schema.statusEvents);
    const [added] = await listJobActivities(db, id);
    await completeActivity(db, added.id);
    await reopenActivity(db, added.id);
    await updateActivity(db, added.id, item('2026-12-14'));
    await deleteActivity(db, added.id);

    expect((await getJob(db, id))!.job.status).toBe('applied');
    expect(await db.$count(schema.statusEvents)).toBe(before);
  });

  it('takes an item off Today when it is done, and back when reopened', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await completeActivity(db, added.id);
    expect(await dueActivities(db, now)).toEqual([]);
    // Completing twice changes nothing.
    expect(await completeActivity(db, added.id)).toBe(false);
    await reopenActivity(db, added.id);
    expect(await dueActivities(db, now)).toHaveLength(1);
  });

  it('moves an item to the day the owner entered, and takes it off Today when that day is far off', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await updateActivity(db, added.id, { kind: 'follow-up', day: '2027-01-20', time: null, notes: 'Later' });
    expect(await dueActivities(db, now)).toEqual([]);
    await updateActivity(db, added.id, { kind: 'deadline', day: '2026-12-14', time: null, notes: 'Sooner' });
    const [moved] = await listJobActivities(db, id);
    expect(moved).toMatchObject({ kind: 'deadline', day: '2026-12-14', notes: 'Sooner' });
    expect(await dueActivities(db, now)).toHaveLength(1);
  });

  it('refuses to schedule around a job that is gone, and leaves its items alone', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await deleteJob(db, id);

    expect(await addActivity(db, id, item('2026-12-14'))).toBe(false);
    expect(await updateActivity(db, added.id, item('2026-12-14'))).toBe(false);
    expect(await completeActivity(db, added.id)).toBe(false);
    expect(await reopenActivity(db, added.id)).toBe(false);
    // Today shows nothing of it; the row itself is left for the day the job comes back.
    expect(await dueActivities(db, now)).toEqual([]);
    expect(await listJobActivities(db, id)).toHaveLength(1);
    // A trashed job's item cannot be deleted either, so restoring the job brings its schedule back.
    expect(await deleteActivity(db, added.id)).toBe(false);
    expect(await listJobActivities(db, id)).toHaveLength(1);
  });

  it('an interview needs a time of day; the other kinds are date-only', () => {
    expect(checkKindTime({ kind: 'interview', time: null })).toBe('An interview needs a time of day.');
    expect(checkKindTime({ kind: 'interview', time: '14:30' })).toBeNull();
    expect(checkKindTime({ kind: 'follow-up', time: '09:00' })).toMatch(/date-only/);
    expect(checkKindTime({ kind: 'deadline', time: null })).toBeNull();
  });

  it('rejects days and times that are not real', () => {
    const input = (over: Record<string, unknown>) => activityInput.safeParse({
      kind: 'follow-up', day: '2026-12-12', time: null, notes: '', ...over,
    });
    expect(input({ day: '2026-02-30' }).success).toBe(false);
    expect(input({ day: '12-12-2026' }).success).toBe(false);
    expect(input({ time: '24:00' }).success).toBe(false);
    expect(input({ time: '9:30' }).success).toBe(false);
    expect(input({ day: '2026-12-12', time: '09:30', kind: 'interview' }).success).toBe(true);
  });

  it('migrates the due and per-job indexes', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`tablename = 'job_activities'`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/job_activities_due.*\(user_id, day\).*WHERE.*completed_at IS NULL/),
      expect.stringMatching(/job_activities_job.*\(user_id, job_id\)$/),
    ]));
  });
});
