import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob } from '@/lib/jobs';

// The boundaries are mocked (who is signed in, Next's cache); the database and the actions are real.
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn(), getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const {
  addActivityAction, addCalendarEntryAction, addEffortEntryAction, deleteActivityAction, deleteCalendarEntryAction,
  deleteEffortEntryAction, downloadEffortsCsvAction, saveActivityAction, saveCalendarEntryAction, saveEffortEntryAction,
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
      .toEqual({ message: 'Scheduled.', ok: true, activityId: expect.any(String) });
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

  it('adds, edits and soft-deletes own effort records, and rejects malformed input without writing', async () => {
    const effort = (over: Record<string, string> = {}) => form({
      day: '2026-12-14', employer: 'Acme GmbH', position: 'Frontend Engineer', kind: 'application', result: '', ...over,
    });
    expect(await addEffortEntryAction(null, effort({ employer: '' }))).toEqual({ message: 'Add an employer.' });
    expect(await addEffortEntryAction(null, effort({ kind: 'coffee' }))).toEqual({ message: 'Choose a kind.' });
    expect(await addEffortEntryAction(null, effort({ day: '2026-02-30' }))).toEqual({ message: 'Pick a real date.' });
    expect(await db.$count(schema.effortEntries)).toBe(0);

    expect(await addEffortEntryAction(null, effort())).toEqual({ message: 'Added.' });
    const [added] = await db.select().from(schema.effortEntries);
    expect(added).toMatchObject({
      day: '2026-12-14', employer: 'Acme GmbH', position: 'Frontend Engineer', kind: 'application', result: '',
      deletedAt: null,
    });

    expect(await saveEffortEntryAction(added!.id, null, effort({ employer: '', position: 'Keep' })))
      .toEqual({ message: 'Add an employer.' });
    expect(await saveEffortEntryAction('00000000-0000-4000-8000-000000000000', null, effort()))
      .toEqual({ message: 'This effort entry is no longer in your report.' });
    expect(await saveEffortEntryAction('not-a-uuid', null, effort()))
      .toEqual({ message: 'This effort entry is no longer in your report.' });
    expect(await saveEffortEntryAction(added!.id, null, effort({
      employer: 'Acme AG', day: '2026-12-15', kind: 'call', result: 'They called back',
    }))).toEqual({ message: 'Saved.' });
    expect((await db.select().from(schema.effortEntries))[0]).toMatchObject({
      employer: 'Acme AG', day: '2026-12-15', kind: 'call', result: 'They called back',
    });

    expect(await deleteEffortEntryAction('not-a-uuid')).toBe(false);
    expect(await deleteEffortEntryAction('00000000-0000-4000-8000-000000000000')).toBe(false);
    expect(await deleteEffortEntryAction(added!.id)).toBe(true);
    expect(await deleteEffortEntryAction(added!.id)).toBe(false);
    expect(await saveEffortEntryAction(added!.id, null, effort())).toEqual({
      message: 'This effort entry is no longer in your report.',
    });
    // Soft delete leaves the marker row; only the live rows leave the report and export.
    expect(await db.$count(schema.effortEntries)).toBe(1);
    expect(await db.select({ deletedAt: schema.effortEntries.deletedAt }).from(schema.effortEntries))
      .toEqual([{ deletedAt: expect.any(Date) }]);
  });

  it('downloads the report as CSV with a byte order mark and refuses malformed requests', async () => {
    expect(await addEffortEntryAction(null, form({
      day: '2026-12-14', employer: '=SUM(A1)', position: 'Developer', kind: 'fair', result: 'Good',
    }))).toEqual({ message: 'Added.' });

    const result = await downloadEffortsCsvAction({ from: '2026-12-01', to: '2026-12-31', lang: 'de' });
    expect(result).toMatchObject({ fileName: 'efforts-2026-12-01_2026-12-31.csv' });
    expect('csv' in result ? result.csv : '').toMatch(/^\uFEFFDatum,Arbeitgeber,Stelle,Ort,Kontakt,Ergebnis\r\n/);
    expect('csv' in result ? result.csv : '').toContain("'=SUM(A1)");

    for (const bad of [
      null, {}, { from: '2026-12-31', to: '2026-12-01', lang: 'de' }, { from: '2026-12-01', to: '2026-12-31', lang: 'fr' },
      { from: '2026-02-30', to: '2026-03-01', lang: 'de' }, { from: '0000-01-01', to: '2026-12-31', lang: 'en' },
    ]) expect(await downloadEffortsCsvAction(bad)).toEqual({ message: 'Choose a valid date range.' });
  });
});
