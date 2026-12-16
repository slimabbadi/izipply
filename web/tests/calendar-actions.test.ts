import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { testDatabase } from './fixtures/database';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob } from '@/lib/jobs';

// The boundaries are mocked (who is signed in, Next's cache); the database and the actions are real.
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn(), getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const {
  addActivityAction, addCalendarEntryAction, deleteActivityAction, deleteCalendarEntryAction, importAction,
  saveActivityAction, saveCalendarEntryAction,
} = await import('@/lib/actions');
const { requireOwner } = await import('@/lib/auth');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

beforeEach(() => {
  vi.mocked(requireOwner).mockResolvedValue();
});

describe('calendar server actions', () => {
  const entry = (over: Record<string, string> = {}) => form({
    title: 'Career fair', day: '2026-12-14', time: '', notes: 'Bring CVs', ...over,
  });

  it('adds, edits and deletes own entries, and rejects malformed input without writing', async () => {
    expect(await addCalendarEntryAction(null, form({ title: '', day: '2026-12-14', time: '', notes: '' })))
      .toEqual({ message: 'Add a title.' });
    expect(await addCalendarEntryAction(null, form({ title: 'Fair', day: '2026-02-30', time: '', notes: '' })))
      .toEqual({ message: 'Pick a real date.' });
    expect(await db.$count(schema.calendarEntries)).toBe(0);

    expect(await addCalendarEntryAction(null, entry())).toEqual({ message: 'Added.' });
    const [added] = await db.select().from(schema.calendarEntries);
    expect(added).toMatchObject({ title: 'Career fair', day: '2026-12-14', time: null, notes: 'Bring CVs' });

    // The typed values stay on an invalid edit; an unknown or malformed id is refused.
    expect(await saveCalendarEntryAction(added!.id, null, form({ title: '', day: '2026-12-15', time: '', notes: 'Keep' })))
      .toEqual({ message: 'Add a title.' });
    expect(await saveCalendarEntryAction('00000000-0000-4000-8000-000000000000', null, entry())).toEqual({
      message: 'This entry is no longer on your calendar.',
    });
    expect(await saveCalendarEntryAction('not-a-uuid', null, entry())).toEqual({
      message: 'This entry is no longer on your calendar.',
    });
    expect(await saveCalendarEntryAction(added!.id, null, entry({ title: 'Fair edited', day: '2026-12-15', time: '09:15' })))
      .toEqual({ message: 'Saved.' });
    expect((await db.select().from(schema.calendarEntries))[0]).toMatchObject({
      title: 'Fair edited', day: '2026-12-15', time: '09:15',
    });

    expect(await deleteCalendarEntryAction('not-a-uuid')).toBe(false);
    expect(await deleteCalendarEntryAction('00000000-0000-4000-8000-000000000000')).toBe(false);
    expect(await deleteCalendarEntryAction(added!.id)).toBe(true);
    expect(await db.$count(schema.calendarEntries)).toBe(0);
  });

  it('keeps schedule actions honest about missing jobs and interview times', async () => {
    const job = (await addJob(db, {
      company: 'Acme', title: 'Developer', location: '', url: '', notes: '', appliedAt: null,
    }, 'saved')).id;
    expect(await addActivityAction('', null, form({ kind: 'follow-up', day: '2026-12-14', time: '', notes: '' })))
      .toEqual({ message: 'Choose a job.' });
    expect(await addActivityAction('not-a-job', null, form({ kind: 'follow-up', day: '2026-12-14', time: '', notes: '' })))
      .toEqual({ message: 'This job is no longer on your list, so nothing was scheduled.' });
    expect(await addActivityAction(job, null, form({ kind: 'interview', day: '2026-12-14', time: '', notes: 'Keep this' })))
      .toEqual({ message: 'An interview needs a time of day.' });
    expect(await addActivityAction(job, null, form({ kind: 'follow-up', day: '2026-12-14', time: '', notes: 'Nudge' })))
      .toEqual({ message: 'Scheduled.' });
    const [item] = await db.select().from(schema.jobActivities);
    expect(await saveActivityAction('not-a-uuid', null, form({ kind: 'follow-up', day: '2026-12-15', time: '', notes: '' }))).toEqual({
      message: 'This scheduled item is no longer on your list.',
    });

    await deleteJob(db, job);
    expect(await addActivityAction(job, null, form({ kind: 'follow-up', day: '2026-12-15', time: '', notes: '' }))).toEqual({
      message: 'This job is no longer on your list, so nothing was scheduled.',
    });
    expect(await saveActivityAction(item!.id, null, form({ kind: 'follow-up', day: '2026-12-15', time: '', notes: '' }))).toEqual({
      message: 'This scheduled item is no longer on your list.',
    });
    expect(await deleteActivityAction('not-a-uuid')).toBe(false);

    // A trashed job's schedule cannot be deleted through the action, so a restore keeps its items.
    expect(await deleteActivityAction(item!.id)).toBe(false);
    expect(await db.$count(schema.jobActivities)).toBe(1);
  });

  it('validates calendar entries in an imported file before importing any of it', async () => {
    const job = {
      id: 'import-with-bad-calendar', company: 'Acme', title: 'Developer', status: 'applied',
      createdAt: 1, updatedAt: 1, history: [{ status: 'applied', at: 1 }],
    };
    const goodEntry = {
      id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-14',
      time: null, notes: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    };
    for (const badEntry of [
      { ...goodEntry, title: '' },
      { ...goodEntry, title: 'Nul\u0000byte' },
      { ...goodEntry, notes: 'Nul\u0000byte' },
      { ...goodEntry, day: '0000-01-01' },
      { ...goodEntry, day: '2200-01-01' },
      { ...goodEntry, createdAt: 1e20 },
      { ...goodEntry, createdAt: -8_640_000_000_000_000 },
      { ...goodEntry, updatedAt: 8_640_000_000_000_001 },
    ]) {
      expect(await importAction([job], undefined, [badEntry]))
        .toBe('The calendar entries in this backup are damaged, so nothing was imported.');
      expect(await db.$count(schema.jobs)).toBe(0);
      expect(await db.$count(schema.calendarEntries)).toBe(0);
    }

    for (const jobWithBadTime of [
      { ...job, appliedAt: 1e20 },
      { ...job, createdAt: 1e20 },
      { ...job, updatedAt: -8_640_000_000_000_000 },
      { ...job, history: [{ status: 'applied', at: 1e20 }] },
      { ...job, activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: '', completedAt: 1e20 }] },
      { ...job, prepNotes: [{ notes: 'Round', questions: '', createdAt: 8_640_000_000_000_001 }] },
    ]) {
      expect(await importAction([jobWithBadTime], undefined, []))
        .toBe('The job list in this backup is damaged, so nothing was imported.');
      expect(await db.$count(schema.jobs)).toBe(0);
      expect(await db.$count(schema.calendarEntries)).toBe(0);
    }

    const message = await importAction([job], undefined, [goodEntry]);
    expect(message).toContain('Added 1 job.');
    expect(message).toContain('Added 1 calendar entry.');
    expect(await importAction([job], undefined, [goodEntry])).toBe('Added 0 jobs. 1 was already here.');
    expect(await db.select({ title: schema.calendarEntries.title }).from(schema.calendarEntries)
      .where(sql`${schema.calendarEntries.id} = ${goodEntry.id}`)).toEqual([{ title: 'Career fair' }]);
    expect(await db.$count(schema.calendarEntries)).toBe(1);
  });

  it('rolls imported jobs back when the calendar insert really fails', async () => {
    const job = {
      id: 'import-rollback', company: 'Rollback Co', title: 'Developer', status: 'applied',
      createdAt: 1, updatedAt: 1, history: [{ status: 'applied', at: 1 }],
    };
    const goodEntry = {
      id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-14',
      time: null, notes: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    };
    await db.execute(sql`ALTER TABLE calendar_entries
      ADD CONSTRAINT reject_calendar_import CHECK (title <> 'Career fair')`);
    await expect(importAction([job], undefined, [goodEntry])).rejects.toThrow();
    expect(await db.$count(schema.jobs)).toBe(0);
    expect(await db.$count(schema.calendarEntries)).toBe(0);
  });
});
