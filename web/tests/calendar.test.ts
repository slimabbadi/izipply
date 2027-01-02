import { describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { calendarDay } from '@shared/calendar-day';
import {
  addCalendarEntry, calendarEntriesFile, calendarEntryFile, calendarEntryInput, calendarItems, deleteCalendarEntry,
  exportCalendarEntries, importCalendarEntries, listCalendarJobs, readCalendarEntry, updateCalendarEntry,
} from '@/lib/calendar';
import {
  CALENDAR_MAX_DATE, CALENDAR_MIN_DATE, calendarHref, calendarRange, calendarRangeLabel, canShiftCalendarDate, dayOfMonth,
  fullDayLabel, groupCalendarItems, isCalendarDay, monthGrid, monthYearLabel, readCalendarFilters, resolveCalendarParams,
  shiftCalendarDate, weekDays,
} from '@/lib/calendar-view';
import { addActivity, completeActivity, deleteActivity, reopenActivity, updateActivity, activityInput } from '@/lib/activities';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob, setStatus } from '@/lib/jobs';
import { purgeJobs } from '@/lib/purge-jobs';
import { exportJson, EXPORT_VERSION } from '@/lib/export';
import { pullChanges } from '@/lib/sync-jobs';
import { testDatabase } from './fixtures/database';

const queries: string[] = [];
const db = testDatabase(queries);
const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };

async function add(company: string, appliedAt: Date | null, status: 'applied' | 'saved' = appliedAt ? 'applied' : 'saved') {
  return (await addJob(db, { ...blank, company, title: 'Developer', appliedAt }, status)).id;
}

const item = (day: string, over: Record<string, unknown> = {}) => ({
  kind: 'follow-up' as const, day, time: null, notes: '', ...over,
});

const entry = async (title: string, day: string, time: string | null = null, notes = '') => {
  expect(await addCalendarEntry(db, calendarEntryInput.parse({ title, day, time, notes }))).toBe(true);
};

describe('calendar items', () => {
  const december = { from: '2026-12-01', to: '2026-12-31' };

  it('shows each source on the day it belongs to, with applied shown once and saved/filled left out', async () => {
    const job = await add('Acme', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, job, 'interviewing', new Date('2026-12-03T10:00:00Z'));
    await setStatus(db, job, 'offer', new Date('2026-12-04T10:00:00Z'));
    const rejected = await add('Rejected Co', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, rejected, 'rejected', new Date('2026-12-05T10:00:00Z'));
    const withdrawn = await add('Withdrawn Co', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, withdrawn, 'withdrawn', new Date('2026-12-06T10:00:00Z'));
    const saved = await add('Saved Co', null, 'saved');
    await setStatus(db, saved, 'filled', new Date('2026-12-07T10:00:00Z'));
    await db.insert(schema.emails).values([
      {
        id: 'interview-mail', jobId: job, from: 'HR <hr@acme.de>', subject: 'Interview invitation', excerpt: 'Come in',
        receivedAt: new Date('2026-12-08T10:00:00Z'), kind: 'interview', phrase: '', state: 'accepted',
      },
      {
        id: 'offer-mail', jobId: job, from: 'HR <hr@acme.de>', subject: 'Offer', excerpt: 'Offer',
        receivedAt: new Date('2026-12-08T10:00:00Z'), kind: 'offer', phrase: '', state: 'accepted',
      },
      {
        id: 'ignored-interview', jobId: job, from: 'HR <hr@acme.de>', subject: 'Ignored', excerpt: '',
        receivedAt: new Date('2026-12-08T10:00:00Z'), kind: 'interview', phrase: '', state: 'ignored',
      },
      {
        id: 'unlinked-interview', jobId: null, from: 'HR <hr@other.de>', subject: 'Other', excerpt: '',
        receivedAt: new Date('2026-12-08T10:00:00Z'), kind: 'interview', phrase: '', state: 'found',
      },
    ]);

    const followUp = { ...item('2026-12-09', { notes: 'Ask for feedback' }), kind: 'follow-up' as const };
    const interview = { kind: 'interview' as const, day: '2026-12-10', time: '14:30', notes: 'Panel' };
    await addActivity(db, job, followUp);
    await addActivity(db, job, interview);
    await addActivity(db, rejected, { kind: 'deadline', day: '2026-12-11', time: null, notes: 'Closes' });
    const done = await add('Done Co', new Date('2026-12-02T10:00:00Z'));
    await addActivity(db, done, { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Sent' });
    const [doneItem] = await db.select().from(schema.jobActivities).where(sql`${schema.jobActivities.jobId} = ${done}`);
    await completeActivity(db, doneItem!.id);
    await entry('Career fair', '2026-12-13', '09:15', 'Bring CVs');
    await entry('Networking call', '2026-12-14');

    const items = await calendarItems(db, december);
    const find = (predicate: (item: (typeof items)[number]) => boolean) => items.filter(predicate);

    // Applied: exactly one per job, never a second copy from the applied status event.
    expect(find((i) => i.type === 'applied')).toHaveLength(4);
    expect(find((i) => i.type === 'applied' && i.jobId === job)).toEqual([
      expect.objectContaining({ day: '2026-12-02', title: 'Applied', jobName: 'Acme · Developer', time: null }),
    ]);
    expect(items.filter((i) => i.type === 'status' && i.jobId === job).map((i) => [i.day, i.title])).toEqual([
      ['2026-12-03', 'Interviewing'], ['2026-12-04', 'Offer'],
    ]);
    expect(find((i) => i.jobId === saved)).toEqual([]);
    expect(find((i) => i.jobId === saved && i.type === 'status')).toEqual([]);
    expect(find((i) => i.jobId === rejected && i.source !== 'activity').map((i) => i.title)).toEqual(['Applied', 'Rejected']);
    expect(find((i) => i.jobId === rejected && i.source === 'activity').map((i) => i.title)).toEqual(['Application deadline']);
    expect(find((i) => i.jobId === withdrawn).map((i) => i.title)).toEqual(['Applied', 'Withdrawn']);

    // Interview emails: one on the day received, named an email, never the interview itself.
    expect(find((i) => i.type === 'email')).toEqual([
      expect.objectContaining({ day: '2026-12-08', title: 'Interview email', jobId: job, source: 'derived' }),
    ]);
    expect(find((i) => i.type === 'email')[0]!.title).not.toBe('Interview');

    // Job schedule items, including done ones.
    expect(find((i) => i.source === 'activity')).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'follow-up', day: '2026-12-09', notes: 'Ask for feedback', done: false, jobId: job }),
      expect.objectContaining({ type: 'interview', day: '2026-12-10', time: '14:30', notes: 'Panel', done: false }),
      expect.objectContaining({ type: 'deadline', day: '2026-12-11', notes: 'Closes' }),
      expect.objectContaining({ type: 'follow-up', day: '2026-12-12', done: true }),
    ]));

    // Own entries.
    expect(find((i) => i.source === 'entry')).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'mine', title: 'Career fair', day: '2026-12-13', time: '09:15', notes: 'Bring CVs' }),
      expect.objectContaining({ type: 'mine', title: 'Networking call', day: '2026-12-14', time: null }),
    ]));
  });

  it('leaves an undated response status off the calendar while keeping its applied date', async () => {
    const job = await add('No date Co', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, job, 'rejected', new Date('2026-12-05T10:00:00Z'));
    await db.update(schema.statusEvents).set({ undated: true }).where(and(
      eq(schema.statusEvents.jobId, job), eq(schema.statusEvents.status, 'rejected'),
    ));
    const dated = await add('Dated Co', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, dated, 'interviewing', new Date('2026-12-05T10:00:00Z'));

    const range = { from: '2026-12-02', to: '2026-12-05' };
    const day = await calendarItems(db, { from: '2026-12-05', to: '2026-12-05' });
    expect(day.filter((item) => item.jobId === job)).toEqual([]);
    // The applied entries show on 2 Dec; only the dated interview appears as a status on 5 Dec.
    const items = await calendarItems(db, range);
    expect(items.filter((item) => item.jobId === job).map((item) => item.type)).toEqual(['applied']);
    expect(items.filter((item) => item.jobId === dated).map((item) => item.type).sort()).toEqual(['applied', 'status']);
  });

  it('uses the owner’s time zone for late applications and across a DST change, keeping interview times as entered', async () => {
    // 23:30 UTC on 12 Dec is 00:30 on 13 Dec in Europe/Berlin.
    const late = await add('Late', new Date('2026-12-12T23:30:00Z'));
    const items = await calendarItems(db, { from: '2026-12-12', to: '2026-12-12' });
    expect(items.filter((i) => i.jobId === late)).toEqual([]);
    const next = await calendarItems(db, { from: '2026-12-13', to: '2026-12-13' });
    expect(next.filter((i) => i.jobId === late)).toEqual([
      expect.objectContaining({ type: 'applied', day: '2026-12-13' }),
    ]);

    // Around the autumn change in Berlin (25 Oct 2026): 00:30 CEST, 23:30 CET, then 00:30 CET next day.
    const autumn = await add('Autumn', new Date('2026-10-24T22:30:00Z'));
    await setStatus(db, autumn, 'interviewing', new Date('2026-10-25T22:30:00Z'));
    const nextDay = await add('Next day', new Date('2026-10-25T23:30:00Z'));
    const october25 = await calendarItems(db, { from: '2026-10-25', to: '2026-10-25' });
    expect(october25.filter((i) => i.jobId === autumn).map((i) => [i.type, i.day])).toEqual([
      ['applied', '2026-10-25'], ['status', '2026-10-25'],
    ]);
    expect(october25.filter((i) => i.jobId === nextDay)).toEqual([]);
    const october26 = await calendarItems(db, { from: '2026-10-26', to: '2026-10-26' });
    expect(october26.filter((i) => i.jobId === nextDay)).toEqual([
      expect.objectContaining({ type: 'applied', day: '2026-10-26' }),
    ]);

    // Wall-clock times on the schedule are shown as stored, not shifted by the zone.
    const job = await add('Wall clock', new Date('2026-10-25T10:00:00Z'));
    await addActivity(db, job, { kind: 'interview', day: '2026-10-25', time: '02:30', notes: '' });
    await entry('Late call', '2026-10-25', '23:30');
    const wall = await calendarItems(db, { from: '2026-10-25', to: '2026-10-25' });
    expect(wall.find((i) => i.type === 'interview')?.time).toBe('02:30');
    expect(wall.find((i) => i.title === 'Late call')?.time).toBe('23:30');
  });

  it('includes both range edges and excludes the days around them', async () => {
    const insideStart = await add('Start', new Date('2026-11-30T23:00:00Z')); // 1 Dec 00:00 CET
    const beforeStart = await add('Before', new Date('2026-11-30T22:59:59Z')); // 30 Nov 23:59:59 CET
    const insideEnd = await add('End', new Date('2026-12-31T22:59:59Z')); // 31 Dec 23:59:59 CET
    const afterEnd = await add('After', new Date('2026-12-31T23:00:00Z')); // 1 Jan 00:00 CET
    const job = await add('Range job', new Date('2026-12-02T10:00:00Z'));
    await addActivity(db, job, item('2026-12-01'));
    await addActivity(db, job, item('2026-12-31'));
    await addActivity(db, job, item('2026-11-30'));
    await addActivity(db, job, item('2027-01-01'));
    await entry('First day', '2026-12-01');
    await entry('Last day', '2026-12-31');
    await entry('Too early', '2026-11-30');
    await entry('Too late', '2027-01-01');

    const items = await calendarItems(db, december);
    const ids = (list: typeof items) => list.map((i) => i.jobId ?? i.title);
    expect(ids(items)).toContain(insideStart);
    expect(ids(items)).toContain(insideEnd);
    expect(ids(items)).not.toContain(beforeStart);
    expect(ids(items)).not.toContain(afterEnd);
    expect(items.filter((i) => i.source === 'activity').map((i) => i.day).sort()).toEqual(['2026-12-01', '2026-12-31']);
    expect(items.filter((i) => i.source === 'entry').map((i) => i.title).sort()).toEqual(['First day', 'Last day']);
  });

  it('shows nothing belonging to a deleted, trashed or purged job, and lists only live jobs', async () => {
    const job = await add('Trashed Co', new Date('2026-12-02T10:00:00Z'));
    await setStatus(db, job, 'interviewing', new Date('2026-12-03T10:00:00Z'));
    await addActivity(db, job, item('2026-12-04'));
    await db.insert(schema.emails).values({
      id: 'trashed-mail', jobId: job, from: 'hr@trashed.de', subject: 'Interview', excerpt: '',
      receivedAt: new Date('2026-12-05T10:00:00Z'), kind: 'interview', phrase: '', state: 'accepted',
    });
    const live = await add('Live Co', new Date('2026-12-06T10:00:00Z'));

    await deleteJob(db, job);
    expect((await calendarItems(db, december)).filter((i) => i.jobId === job)).toEqual([]);
    expect((await listCalendarJobs(db)).map((j) => j.id)).toEqual([live]);

    expect(await purgeJobs(db, [job])).toBe(1);
    expect((await calendarItems(db, december)).filter((i) => i.jobId === job)).toEqual([]);
    expect((await listCalendarJobs(db)).map((j) => j.id)).toEqual([live]);
  });
});

describe('calendar entry mutating paths', () => {
  it('says when the job of a scheduled item is closed, so nothing for it counts as still ahead', async () => {
    const job = await add('Acme', new Date('2026-12-01T10:00:00Z'));
    await addActivity(db, job, { kind: 'interview', day: '2026-12-10', time: '14:30', notes: '' });
    const closed = async () => (await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).find((i) => i.source === 'activity')!.closed;
    expect(await closed()).toBe(false);
    await setStatus(db, job, 'rejected');
    expect(await closed()).toBe(true);
  });

  it('adds, edits, completes, reopens and deletes scheduled items on a live job', async () => {
    const job = await add('Acme', new Date('2026-12-01T10:00:00Z'));
    expect(await addActivity(db, job, { kind: 'interview', day: '2026-12-10', time: '14:30', notes: 'Panel' })).not.toBeNull();
    let items = (await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).filter((i) => i.source === 'activity');
    const id = items[0]!.activityId!;
    expect(items[0]).toMatchObject({ type: 'interview', time: '14:30', done: false, notes: 'Panel' });

    expect(await updateActivity(db, id, { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' })).toBe(true);
    items = (await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).filter((i) => i.source === 'activity');
    expect(items[0]).toMatchObject({ type: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' });

    expect(await completeActivity(db, id)).toBe(true);
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).find((i) => i.activityId === id)?.done).toBe(true);
    expect(await completeActivity(db, id)).toBe(false);
    expect(await reopenActivity(db, id)).toBe(true);
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).find((i) => i.activityId === id)?.done).toBe(false);

    // Unknown and malformed ids are refused.
    expect(await updateActivity(db, '00000000-0000-4000-8000-000000000000', activityInput.parse(item('2026-12-13')))).toBe(false);
    expect(await updateActivity(db, 'not-a-uuid', activityInput.parse(item('2026-12-13')))).toBe(false);
    expect(await completeActivity(db, '00000000-0000-4000-8000-000000000000')).toBe(false);
    expect(await reopenActivity(db, '00000000-0000-4000-8000-000000000000')).toBe(false);

    expect(await deleteActivity(db, id)).toBe(true);
    expect(await deleteActivity(db, id)).toBe(false);
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).filter((i) => i.source === 'activity')).toEqual([]);

    // A deleted job refuses new and changed schedule items.
    await deleteJob(db, job);
    expect(await addActivity(db, job, activityInput.parse(item('2026-12-14')))).toBeNull();
    expect(await updateActivity(db, id, activityInput.parse(item('2026-12-14')))).toBe(false);
  });

  it('adds, edits and deletes own entries, rejects malformed input, and refuses unknown ids', async () => {
    expect(calendarEntryInput.safeParse({ title: 'Career fair', day: '2026-12-14', time: null, notes: '' }).success).toBe(true);
    expect(calendarEntryInput.safeParse({ title: '  Fair  ', day: '2026-12-14' })).toMatchObject({
      success: true, data: { title: 'Fair', day: '2026-12-14', time: null, notes: '' },
    });
    for (const day of [CALENDAR_MIN_DATE, CALENDAR_MAX_DATE]) {
      expect(calendarEntryInput.safeParse({ title: 'Edge', day, time: null, notes: '' }).success, day).toBe(true);
    }
    for (const bad of [
      { title: '', day: '2026-12-14', time: null, notes: '' },
      { title: '   ', day: '2026-12-14', time: null, notes: '' },
      { title: 'x'.repeat(201), day: '2026-12-14', time: null, notes: '' },
      { title: 'Bad day', day: '2026-02-30', time: null, notes: '' },
      { title: 'Bad day', day: '14-12-2026', time: null, notes: '' },
      { title: 'Bad day', day: '0000-01-01', time: null, notes: '' },
      { title: 'Too early', day: '1899-12-31', time: null, notes: '' },
      { title: 'Too late', day: '2200-01-01', time: null, notes: '' },
      { title: 'Too late', day: '9999-12-31', time: null, notes: '' },
      { title: 'Bad\u0000title', day: '2026-12-14', time: null, notes: '' },
      { title: 'Bad time', day: '2026-12-14', time: '9:15', notes: '' },
      { title: 'Bad time', day: '2026-12-14', time: '24:00', notes: '' },
      { title: 'Long notes', day: '2026-12-14', time: null, notes: 'x'.repeat(2_001) },
      { title: 'Bad notes', day: '2026-12-14', time: null, notes: 'Nul\u0000byte' },
    ]) expect(calendarEntryInput.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);

    // Activity days keep every four-digit year Postgres accepts, refusing only year 0000.
    expect(activityInput.safeParse(item('9999-12-31')).success).toBe(true);
    expect(activityInput.safeParse(item('0001-01-01')).success).toBe(true);
    expect(activityInput.safeParse(item('0000-01-01')).success).toBe(false);

    const missingTitle = readCalendarEntry(new FormData());
    expect(missingTitle).toEqual({ message: 'Add a title.' });
    const form = new FormData();
    form.set('title', 'Career fair');
    form.set('day', '2026-12-14');
    form.set('time', '');
    form.set('notes', 'Bring CVs');
    expect(readCalendarEntry(form)).toEqual({ data: { title: 'Career fair', day: '2026-12-14', time: null, notes: 'Bring CVs' } });

    expect(await addCalendarEntry(db, { title: 'Career fair', day: '2026-12-14', time: null, notes: 'Bring CVs' })).toBe(true);
    let entries = await exportCalendarEntries(db);
    expect(entries).toEqual([expect.objectContaining({ title: 'Career fair', day: '2026-12-14', time: null, notes: 'Bring CVs' })]);
    const id = entries[0]!.id;

    expect(await updateCalendarEntry(db, id, { title: 'Career fair', day: '2026-12-15', time: '09:15', notes: 'Hall 2' })).toBe(true);
    const changed = (await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).find((i) => i.entryId === id);
    expect(changed).toMatchObject({ day: '2026-12-15', time: '09:15', title: 'Career fair', notes: 'Hall 2' });

    expect(await updateCalendarEntry(db, '00000000-0000-4000-8000-000000000000', { title: 'Nope', day: '2026-12-15', time: null, notes: '' })).toBe(false);
    expect(await updateCalendarEntry(db, 'not-a-uuid', { title: 'Nope', day: '2026-12-15', time: null, notes: '' })).toBe(false);
    expect(await deleteCalendarEntry(db, '00000000-0000-4000-8000-000000000000')).toBe(false);
    expect(await deleteCalendarEntry(db, 'not-a-uuid')).toBe(false);

    expect(await deleteCalendarEntry(db, id)).toBe(true);
    expect(await deleteCalendarEntry(db, id)).toBe(false);
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).filter((i) => i.source === 'entry')).toEqual([]);
  });

  it('migrates the day-range indexes the calendar queries use', async () => {
    const rows = await db.select({ name: sql<string>`indexname`, definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`indexname IN ('calendar_entries_day', 'jobs_applied_at', 'job_activities_day', 'status_events_at', 'emails_interview_received')`);
    const byName = new Map(rows.map((row) => [row.name, row.definition]));
    expect(byName.get('calendar_entries_day')).toMatch(/\(day\)$/);
    expect(byName.get('job_activities_day')).toMatch(/\(day\)$/);
    expect(byName.get('jobs_applied_at')).toMatch(/\(applied_at\).*WHERE.*applied_at IS NOT NULL.*deleted_at IS NULL/);
    expect(byName.get('status_events_at')).toMatch(/\(at\).*WHERE.*interviewing.*offer.*rejected.*withdrawn/);
    expect(byName.get('emails_interview_received')).toMatch(/\(received_at\).*WHERE.*kind.*interview.*state.*ignored/);
  });

  it('never changes a job’s status and never reaches extension sync', async () => {
    const job = await add('Acme', new Date('2026-12-01T10:00:00Z'));
    const cursor = (await pullChanges(db, 0)).cursor;
    const before = await db.$count(schema.statusEvents);
    await addActivity(db, job, { kind: 'interview', day: '2026-12-10', time: '14:30', notes: '' });
    await entry('Career fair', '2026-12-14');
    const [scheduled] = (await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' })).filter((i) => i.source === 'activity');
    await updateActivity(db, scheduled!.activityId!, { kind: 'deadline', day: '2026-12-11', time: null, notes: '' });
    await completeActivity(db, scheduled!.activityId!);
    await reopenActivity(db, scheduled!.activityId!);
    await deleteActivity(db, scheduled!.activityId!);

    const [row] = await db.select({ status: schema.jobs.status }).from(schema.jobs).where(sql`${schema.jobs.id} = ${job}`);
    expect(row!.status).toBe('applied');
    expect(await db.$count(schema.statusEvents)).toBe(before);
    expect((await pullChanges(db, cursor)).changes).toEqual([]);
  });
});

describe('calendar export and import', () => {
  it('exports own entries, imports them once, and re-importing the same file changes nothing', async () => {
    await entry('Career fair', '2026-12-14', null, 'Bring CVs');
    await entry('Networking call', '2026-12-15', '18:00');
    const exported = await exportCalendarEntries(db);
    expect(exported).toHaveLength(2);
    expect(calendarEntriesFile.safeParse(exported).success).toBe(true);

    const file = JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z'), undefined, exported));
    expect(file).toMatchObject({ format: 'jobfill-jobs', version: EXPORT_VERSION, calendarEntries: exported });
    expect(EXPORT_VERSION).toBe(5);

    await db.delete(schema.calendarEntries);
    expect(await importCalendarEntries(db, file.calendarEntries)).toEqual({ added: 2, skipped: 0 });
    expect(await importCalendarEntries(db, file.calendarEntries)).toEqual({ added: 0, skipped: 2 });
    expect(await db.$count(schema.calendarEntries)).toBe(2);
    expect(await exportCalendarEntries(db)).toEqual(exported);

    // An edit after the first import stays; the older copy in the file must not overwrite it.
    const first = (await exportCalendarEntries(db))[0]!;
    await updateCalendarEntry(db, first.id, { title: 'Changed here', day: first.day, time: first.time, notes: first.notes });
    expect(await importCalendarEntries(db, file.calendarEntries)).toEqual({ added: 0, skipped: 2 });
    expect((await exportCalendarEntries(db)).find((row) => row.id === first.id)?.title).toBe('Changed here');
  });

  it('validates the whole imported list before writing anything', async () => {
    const valid = {
      id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-14',
      time: null, notes: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    };
    expect(calendarEntryFile.safeParse(valid).success).toBe(true);
    const bad = [
      { ...valid, title: '' },
      { ...valid, title: 'x'.repeat(201) },
      { ...valid, title: 'Nul\u0000byte' },
      { ...valid, day: '2026-02-30' },
      { ...valid, day: '0000-01-01' },
      { ...valid, day: '2200-01-01' },
      { ...valid, time: '25:00' },
      { ...valid, id: 'not-a-uuid' },
      { ...valid, notes: 'x'.repeat(2_001) },
      { ...valid, notes: 'Nul\u0000byte' },
      { ...valid, createdAt: 1e20 },
      { ...valid, createdAt: Infinity },
      { ...valid, createdAt: NaN },
      { ...valid, updatedAt: -1 },
      { ...valid, updatedAt: 8_640_000_000_000_001 },
    ];
    for (const file of bad) {
      expect(calendarEntriesFile.safeParse([valid, file]).success).toBe(false);
      await expect(importCalendarEntries(db, [valid, file])).rejects.toThrow();
      expect(await db.$count(schema.calendarEntries)).toBe(0);
    }
  });

  it('imports more entries than one Postgres insert can bind', async () => {
    const many = Array.from({ length: 10_000 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      title: `Entry ${index + 1}`, day: '2026-12-14', time: null, notes: '',
      createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    }));
    expect(await importCalendarEntries(db, many)).toEqual({ added: 10_000, skipped: 0 });
    expect(await db.$count(schema.calendarEntries)).toBe(10_000);
    expect(queries.filter((query) => /insert into "calendar_entries"/i.test(query))).toHaveLength(10);
  });
});

describe('calendar URL state and view maths', () => {
  const today = '2026-12-15';

  it('falls back safely on missing or bad view, date and filter params', () => {
    expect(resolveCalendarParams({}, today)).toEqual({
      view: 'month', date: today, filters: ['applied', 'status', 'interview', 'follow-up', 'deadline', 'email', 'mine'],
      from: '2026-11-30', to: '2027-01-03',
    });
    expect(resolveCalendarParams({ view: 'year', date: '2026-02-30' }, today)).toMatchObject({ view: 'month', date: today });
    expect(resolveCalendarParams({ view: 'week', date: '2026-12-10' }, today)).toEqual({
      view: 'week', date: '2026-12-10',
      filters: ['applied', 'status', 'interview', 'follow-up', 'deadline', 'email', 'mine'],
      from: '2026-12-07', to: '2026-12-13',
    });
    expect(resolveCalendarParams({ view: 'list', date: '2026-12-10' }, today)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(resolveCalendarParams({ date: ['2026-12-10', '2026-12-11'] }, today).date).toBe('2026-12-10');
    expect(readCalendarFilters('email,status,status,unknown')).toEqual(['status', 'email']);
    expect(readCalendarFilters('unknown')).toEqual(['applied', 'status', 'interview', 'follow-up', 'deadline', 'email', 'mine']);
    expect(readCalendarFilters('')).toEqual(['applied', 'status', 'interview', 'follow-up', 'deadline', 'email', 'mine']);
    expect(readCalendarFilters('none')).toEqual([]);
    expect(isCalendarDay('2026-12-15')).toBe(true);
    expect(isCalendarDay('2026-02-30')).toBe(false);
    expect(isCalendarDay(CALENDAR_MIN_DATE)).toBe(true);
    expect(isCalendarDay(CALENDAR_MAX_DATE)).toBe(true);
    for (const extreme of ['0000-01-01', '9999-12-31', '1899-12-31', '2200-01-01']) {
      expect(isCalendarDay(extreme), extreme).toBe(false);
      expect(resolveCalendarParams({ date: extreme }, today).date, extreme).toBe(today);
    }
  });

  it('builds clean links and moves by month or week', () => {
    const all = readCalendarFilters(undefined);
    expect(calendarHref({ view: 'month', date: today, filters: all }, today)).toBe('/calendar');
    expect(calendarHref({ view: 'week', date: '2026-12-20', filters: ['status', 'email'] }, today))
      .toBe('/calendar?view=week&date=2026-12-20&f=status,email');
    expect(calendarHref({ view: 'list', date: today, filters: [] }, today)).toBe('/calendar?view=list&f=none');
    expect(shiftCalendarDate('2026-12-15', 'month', -1)).toBe('2026-11-15');
    expect(shiftCalendarDate('2026-01-31', 'month', 1)).toBe('2026-02-28');
    expect(shiftCalendarDate('2028-01-31', 'month', 1)).toBe('2028-02-29');
    expect(shiftCalendarDate('2026-12-15', 'week', 1)).toBe('2026-12-22');

    // Navigation stops and clamps at the accepted range edges.
    expect(shiftCalendarDate('1900-01-15', 'month', -1)).toBe('1900-01-01');
    expect(shiftCalendarDate('2199-12-15', 'month', 1)).toBe('2199-12-31');
    expect(shiftCalendarDate('1900-01-03', 'week', -1)).toBe('1900-01-01');
    expect(shiftCalendarDate('2199-12-30', 'week', 1)).toBe('2199-12-31');
    expect(canShiftCalendarDate('1900-01-01', 'month', -1)).toBe(false);
    expect(canShiftCalendarDate('1900-01-01', 'month', 1)).toBe(true);
    expect(canShiftCalendarDate('2199-12-31', 'month', 1)).toBe(false);
    expect(canShiftCalendarDate('2199-12-31', 'month', -1)).toBe(true);
    expect(canShiftCalendarDate('1900-01-01', 'week', -1)).toBe(false);
    expect(canShiftCalendarDate('2199-12-31', 'week', 1)).toBe(false);
  });

  it('draws a Monday-first month grid of at most six weeks and a Monday-first week', () => {
    const grid = monthGrid('2026-12-15');
    expect(grid[0]).toBe('2026-11-30');
    expect(grid[grid.length - 1]).toBe('2027-01-03');
    expect(grid).toHaveLength(35);
    expect(calendarDay(grid[0]!).getUTCDay()).toBe(1);
    for (const month of ['2026-02-01', '2026-08-01', '2027-01-01', '2028-02-01']) {
      const days = monthGrid(month);
      expect(days.length).toBeLessThanOrEqual(42);
      expect(days.length % 7).toBe(0);
      expect(calendarDay(days[0]!).getUTCDay()).toBe(1);
    }
    const week = weekDays('2026-12-15');
    expect(week).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);

    // A grid at either edge may show days past the anchor range, and those stay real days.
    const early = monthGrid(CALENDAR_MIN_DATE);
    expect(early[0]).toBe('1900-01-01');
    const late = monthGrid(CALENDAR_MAX_DATE);
    expect(late.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))).toBe(true);
    expect(calendarRange('month', CALENDAR_MAX_DATE)).toEqual({ from: late[0], to: late[late.length - 1] });
    expect(late[late.length - 1]! > CALENDAR_MAX_DATE).toBe(true);
    expect(weekDays(CALENDAR_MAX_DATE)).toEqual([
      '2199-12-30', '2199-12-31', '2200-01-01', '2200-01-02', '2200-01-03', '2200-01-04', '2200-01-05',
    ]);
    expect(calendarRange('week', CALENDAR_MAX_DATE)).toEqual({ from: '2199-12-30', to: '2200-01-05' });
  });

  it('words days, ranges and groups them chronologically', () => {
    expect(fullDayLabel('2026-12-14')).toBe('Monday, 14 December 2026');
    expect(monthYearLabel('2026-12-15')).toBe('December 2026');
    expect(calendarRangeLabel({ from: '2026-11-30', to: '2027-01-03' })).toBe('30 Nov 2026 – 3 Jan 2027');
    expect(calendarRangeLabel({ from: '2026-12-01', to: '2026-12-31' })).toBe('1 Dec – 31 Dec 2026');
    expect(dayOfMonth('2026-12-05')).toBe(5);
    const items = [
      { key: 'b', type: 'mine' as const, day: '2026-12-02', time: '14:00', title: 'B', source: 'entry' as const },
      { key: 'a', type: 'mine' as const, day: '2026-12-01', time: null, title: 'A', source: 'entry' as const },
      { key: 'c', type: 'mine' as const, day: '2026-12-02', time: '09:00', title: 'C', source: 'entry' as const },
    ];
    expect(groupCalendarItems(items).map((group) => [group.day, group.items.map((entry) => entry.title)])).toEqual([
      ['2026-12-01', ['A']],
      ['2026-12-02', ['C', 'B']],
    ]);
  });
});
