import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS } from '@shared/notifications';
import * as schema from '@/lib/db/schema';
import { dayMoment } from '@/lib/dates';
import { addJob, deleteJob } from '@/lib/jobs';
import { applicationStreak, homeLayout, recentEvents, resetHomeLayout, saveHomeLayout } from '@/lib/home';
import { DEFAULT_HOME_WIDGETS, HOME_WIDGET_IDS, defaultHomeLayout, groupHomeEvents, homeWidgetSpans, mergeHomeLayout, parseHomeLayout } from '@/lib/home-layout';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db } = dataSuite();

describe('home layout and recent events', () => {
  it('defaults to the curated order with only the core widgets on', () => {
    expect(defaultHomeLayout()).toEqual({
      widgets: [
        { id: 'replies', on: true },
        { id: 'schedule', on: true },
        { id: 'waiting', on: true },
        { id: 'found', on: true },
        { id: 'board', on: true },
        { id: 'analytics', on: true },
        { id: 'events', on: false },
        { id: 'suggestions', on: false },
        { id: 'calendar', on: false },
        { id: 'efforts', on: false },
        { id: 'gmail', on: false },
        { id: 'trash', on: false },
      ],
      range: 3,
    });
  });

  it('drops unknown widgets, keeps saved order and explicit switches, and adds missing widgets with their defaults', () => {
    const parsed = parseHomeLayout({
      widgets: [
        { id: 'events', on: false },
        { id: 'made-up', on: true },
        { id: 'replies', on: false },
        { id: 'suggestions', on: true },
        { id: 'events', on: true },
      ],
      range: 7,
    });
    expect(parsed.range).toBe(7);
    expect(parsed.widgets.slice(0, 3)).toEqual([
      { id: 'events', on: false },
      { id: 'replies', on: false },
      { id: 'suggestions', on: true },
    ]);
    const missing = HOME_WIDGET_IDS.filter((id) => id !== 'events' && id !== 'replies' && id !== 'suggestions');
    expect(parsed.widgets.slice(3).map((widget) => widget.id)).toEqual(missing);
    expect(parsed.widgets.slice(3).map((widget) => widget.on))
      .toEqual(missing.map((id) => DEFAULT_HOME_WIDGETS[id]));
    expect(mergeHomeLayout(parsed)).toEqual(parsed);
  });

  it('falls back to the default order, range and switches for empty or damaged values', () => {
    const defaults = defaultHomeLayout();
    expect(parseHomeLayout(null)).toEqual(defaults);
    expect(parseHomeLayout({ widgets: 'nope', range: 2 })).toEqual(defaults);
    expect(parseHomeLayout({ widgets: [], range: 7 })).toEqual({ ...defaults, range: 7 });
  });

  it('balances small Home widgets on the wide grid without leaving an orphan gap', () => {
    const spans = (ids: Parameters<typeof homeWidgetSpans>[0]) => [...homeWidgetSpans(ids)].map(([id, placement]) => [id, placement.span]);
    const fullRows = (ids: Parameters<typeof homeWidgetSpans>[0]) =>
      [...homeWidgetSpans(ids)].filter(([, placement]) => placement.narrowFull).map(([id]) => id);
    expect(spans(['waiting', 'schedule', 'gmail', 'analytics', 'calendar', 'efforts', 'board', 'events'])).toEqual([
      ['waiting', 'wide'],
      ['schedule', 'third'],
      ['gmail', 'third'],
      ['analytics', 'third'],
      ['calendar', 'third'],
      ['efforts', 'third'],
      ['board', 'third'],
      ['events', 'wide'],
    ]);
    expect(fullRows(['waiting', 'schedule', 'gmail', 'analytics', 'calendar', 'efforts', 'board', 'events'])).toEqual([]);
    // With Trash shown as a seventh small widget, the last four pair into two rows of halves.
    expect(spans(['schedule', 'gmail', 'analytics', 'calendar', 'efforts', 'board', 'trash'])).toEqual([
      ['schedule', 'third'],
      ['gmail', 'third'],
      ['analytics', 'third'],
      ['calendar', 'half'],
      ['efforts', 'half'],
      ['board', 'half'],
      ['trash', 'half'],
    ]);
    expect(fullRows(['schedule', 'gmail', 'analytics', 'calendar', 'efforts', 'board', 'trash'])).toEqual(['trash']);
    expect(spans(['schedule', 'gmail', 'analytics', 'calendar', 'efforts'])).toEqual([
      ['schedule', 'third'],
      ['gmail', 'third'],
      ['analytics', 'third'],
      ['calendar', 'half'],
      ['efforts', 'half'],
    ]);
    expect(spans(['schedule', 'gmail', 'analytics', 'calendar'])).toEqual([
      ['schedule', 'half'],
      ['gmail', 'half'],
      ['analytics', 'half'],
      ['calendar', 'half'],
    ]);
    expect(spans(['schedule', 'gmail'])).toEqual([['schedule', 'half'], ['gmail', 'half']]);
    expect(spans(['schedule'])).toEqual([['schedule', 'wide']]);
    expect(spans([])).toEqual([]);
  });

  it('reads recent events in one narrow query', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'recent-query', company: 'Recent Co', title: 'Developer', location: 'Berlin',
      url: 'https://recent.example/1', urlKey: 'recent.example/1', source: 'Company site',
      status: 'interviewing', notes: 'private note', postingText: 'private posting',
      createdAt: new Date('2026-12-16T08:00:00Z'), updatedAt: new Date('2026-12-16T08:00:00Z'),
    });
    await db.insert(schema.statusEvents).values({
      id: 'recent-status', jobId: 'recent-query', status: 'interviewing', at: new Date('2026-12-16T09:00:00Z'),
    });
    queries.length = 0;
    const events = await recentEvents(db, 3, now);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/select 'status' as kind/i);
    expect(queries[0]).not.toMatch(/"(excerpt|subject|text|notes|url|url_key|posting_text|refresh_token|company_meta|requirements|tasks)"/);
    expect(events.map((event) => event.kind).sort()).toEqual(['job', 'status']);
    expect(events.find((event) => event.kind === 'status')).toMatchObject({
      label: 'Moved to Interviewing', status: 'interviewing', detail: 'Recent Co · Developer',
      href: '/jobs/recent-query', day: '2026-12-16',
    });
  });

  it('leaves undated status events out of recent activity while dated ones still show', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'undated-recent', company: 'Undated Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'rejected', notes: '', createdAt: new Date('2026-12-10T08:00:00Z'), updatedAt: new Date('2026-12-16T10:00:00Z'),
    });
    await db.insert(schema.statusEvents).values([
      { id: 'dated-change', jobId: 'undated-recent', status: 'interviewing', at: new Date('2026-12-16T09:00:00Z') },
      { id: 'undated-change', jobId: 'undated-recent', status: 'rejected', at: new Date('2026-12-16T10:00:00Z'), undated: true },
    ]);
    const events = await recentEvents(db, 3, now);
    const keys = events.map((event) => event.key);
    expect(keys).toContain('status:dated-change');
    expect(keys).not.toContain('status:undated-change');
  });

  it('keeps the web email kinds and the shared notification kinds the same list', () => {
    expect(schema.EMAIL_KINDS).toEqual(NOTIFICATION_KINDS);
  });

  it('shows each reply kind’s suggested status in recent events and omits it for unsorted or unknown kinds', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    const at = new Date('2026-12-16T10:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'reply-kinds', company: 'Reply Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', createdAt: new Date('2026-12-10T08:00:00Z'), updatedAt: new Date('2026-12-10T08:00:00Z'),
    });
    const kinds = [
      ['received', 'Reply filed: Application received', 'applied'],
      ['interview', 'Reply filed: Interview invitation', 'interviewing'],
      ['offer', 'Reply filed: Job offer', 'offer'],
      ['rejected', 'Reply filed: Rejection', 'rejected'],
      ['unsorted', 'Reply filed: New email', undefined],
    ] as const;
    await db.insert(schema.emails).values(kinds.map(([kind]) => ({
      id: `reply-${kind}`, jobId: 'reply-kinds', from: 'hr@example.de', subject: 'Reply', excerpt: '',
      receivedAt: at, filedAt: at, kind, phrase: '', state: 'accepted' as const,
    })));
    await db.insert(schema.emails).values({
      id: 'reply-mixed', jobId: 'reply-kinds', from: 'hr@example.de', subject: 'Reply', excerpt: '',
      receivedAt: at, filedAt: at, kind: 'rejected', invited: true, phrase: '', state: 'pending',
    });
    await db.execute(sql`
      insert into emails (id, "from", subject, excerpt, received_at, filed_at, kind, phrase, state, job_id)
      values ('reply-mystery', 'hr@example.de', 'Reply', '', '2026-12-16T10:00:00Z', '2026-12-16T10:00:00Z', 'mystery', '', 'accepted', 'reply-kinds')
    `);
    queries.length = 0;
    const events = await recentEvents(db, 3, now);
    expect(queries).toHaveLength(1);
    for (const [kind, label, status] of kinds) {
      const event = events.find((item) => item.key === `reply:reply-${kind}`);
      expect(event?.label, kind).toBe(label);
      if (status) expect(event?.status, kind).toBe(status);
      else expect(event, kind).not.toHaveProperty('status');
    }
    const mixed = events.find((item) => item.key === 'reply:reply-mixed');
    expect(mixed).toMatchObject({ label: 'Reply filed: New email' });
    expect(mixed).not.toHaveProperty('status');
    const unknown = events.find((item) => item.key === 'reply:reply-mystery');
    expect(unknown).toMatchObject({ label: 'Reply filed: email' });
    expect(unknown).not.toHaveProperty('status');
  });

  it('orders same-instant status events by lifecycle before id in recent events', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    const at = new Date('2026-12-16T09:00:00Z');
    const job = (id: string) => ({
      id, company: `${id} Co`, title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'rejected' as const, notes: '', createdAt: new Date('2026-12-10T08:00:00Z'),
      updatedAt: new Date('2026-12-10T08:00:00Z'),
    });
    await db.insert(schema.jobs).values([job('tie-a'), job('tie-b')]);
    await db.insert(schema.statusEvents).values([
      { id: 'a-applied', jobId: 'tie-a', status: 'applied', at },
      { id: 'z-rejected', jobId: 'tie-a', status: 'rejected', at },
      { id: 'z-applied', jobId: 'tie-b', status: 'applied', at },
      { id: 'a-rejected', jobId: 'tie-b', status: 'rejected', at },
    ]);
    const events = await recentEvents(db, 3, now);
    expect(events.map((event) => event.key)).toEqual([
      'status:a-rejected', 'status:z-rejected', 'status:a-applied', 'status:z-applied',
    ]);
  });

  it('starts and ends each range at local midnight in the owner’s time zone and groups by that day', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'boundary', company: 'Boundary Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'saved', notes: '', createdAt: new Date('2026-12-01T09:00:00Z'), updatedAt: new Date('2026-12-01T09:00:00Z'),
    });
    const at = (id: string, iso: string) => ({ id, jobId: 'boundary', status: 'applied' as const, at: new Date(iso) });
    await db.insert(schema.statusEvents).values([
      at('r7-before', '2026-12-10T22:59:59Z'),
      at('r7-start', '2026-12-10T23:00:00Z'),
      at('r3-before', '2026-12-14T22:59:59Z'),
      at('r3-start', '2026-12-14T23:00:00Z'),
      at('r1-before', '2026-12-16T22:59:59Z'),
      at('r1-start', '2026-12-16T23:00:00Z'),
      at('r1-inside', '2026-12-17T08:00:00Z'),
    ]);
    const ids = (events: { key: string }[]) => events.map((event) => event.key.replace('status:', ''));
    expect(ids(await recentEvents(db, 1, now))).toEqual(['r1-inside', 'r1-start']);
    expect(ids(await recentEvents(db, 3, now))).toEqual(['r1-inside', 'r1-start', 'r1-before', 'r3-start']);
    expect(ids(await recentEvents(db, 7, now))).toEqual([
      'r1-inside', 'r1-start', 'r1-before', 'r3-start', 'r3-before', 'r7-start',
    ]);
    const events = await recentEvents(db, 7, now);
    expect(events.find((event) => event.key === 'status:r1-start')?.day).toBe('2026-12-17');
    expect(events.find((event) => event.key === 'status:r1-before')?.day).toBe('2026-12-16');
    expect(events.find((event) => event.key === 'status:r3-start')?.day).toBe('2026-12-15');
    const groups = groupHomeEvents(events, '2026-12-17');
    expect(groups.map((group) => [group.day, group.label])).toEqual([
      ['2026-12-17', 'Today'],
      ['2026-12-16', 'Yesterday'],
      ['2026-12-15', 'Tue 15 Dec'],
      ['2026-12-14', 'Mon 14 Dec'],
      ['2026-12-11', 'Fri 11 Dec'],
    ]);
  });

  it('lists every event kind from live jobs and efforts and leaves deleted jobs and entries out', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    const job = (id: string, extra: Partial<typeof schema.jobs.$inferInsert> = {}) => ({
      id, company: `${id} Co`, title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied' as const, notes: '', createdAt: new Date('2026-12-16T08:00:00Z'),
      updatedAt: new Date('2026-12-16T08:00:00Z'), ...extra,
    });
    await db.insert(schema.jobs).values([
      job('live'),
      job('deleted', {
        createdAt: new Date('2026-12-16T08:30:00Z'),
        deletedAt: new Date('2026-12-16T20:00:00Z'), trashedAt: new Date('2026-12-16T20:00:00Z'),
      }),
    ]);
    await db.insert(schema.statusEvents).values([
      { id: 'live-status', jobId: 'live', status: 'interviewing', at: new Date('2026-12-16T09:00:00Z') },
      { id: 'deleted-status', jobId: 'deleted', status: 'interviewing', at: new Date('2026-12-16T09:30:00Z') },
    ]);
    const mail = (
      id: string, jobId: string, state: 'accepted' | 'pending' | 'ignored', filedAt: Date,
      kind: 'received' | 'rejected' = 'received',
    ) => ({
      id, jobId, state, kind, filedAt, receivedAt: filedAt,
      from: 'hr@example.de', subject: 'Private subject', excerpt: 'private excerpt', phrase: '',
    });
    await db.insert(schema.emails).values([
      mail('live-accepted', 'live', 'accepted', new Date('2026-12-16T10:00:00Z')),
      mail('live-rejected', 'live', 'accepted', new Date('2026-12-16T10:30:00Z'), 'rejected'),
      mail('live-pending', 'live', 'pending', new Date('2026-12-16T11:00:00Z')),
      mail('live-ignored', 'live', 'ignored', new Date('2026-12-16T12:00:00Z')),
      mail('deleted-reply', 'deleted', 'accepted', new Date('2026-12-16T11:30:00Z')),
    ]);
    const liveActivity = '11111111-1111-4111-8111-111111111111';
    const deletedActivity = '22222222-2222-4222-8222-222222222222';
    const liveEffort = '33333333-3333-4333-8333-333333333333';
    const goneEffort = '44444444-4444-4444-8444-444444444444';
    await db.insert(schema.jobActivities).values([
      {
        id: liveActivity, jobId: 'live', kind: 'follow-up', day: '2026-12-16', notes: '',
        createdAt: new Date('2026-12-15T10:00:00Z'), completedAt: new Date('2026-12-16T14:00:00Z'),
        updatedAt: new Date('2026-12-16T14:00:00Z'),
      },
      {
        id: deletedActivity, jobId: 'deleted', kind: 'interview', day: '2026-12-16', time: '10:00', notes: '',
        createdAt: new Date('2026-12-16T10:00:00Z'), updatedAt: new Date('2026-12-16T10:00:00Z'),
      },
    ]);
    await db.insert(schema.effortEntries).values([
      {
        id: liveEffort, day: '2026-12-16', employer: 'Effort Co', position: 'Engineer', kind: 'call', result: '',
        createdAt: new Date('2026-12-16T15:00:00Z'), updatedAt: new Date('2026-12-16T15:00:00Z'),
      },
      {
        id: goneEffort, day: '2026-12-16', employer: 'Gone Effort Co', position: 'Engineer', kind: 'call', result: '',
        createdAt: new Date('2026-12-16T16:00:00Z'), updatedAt: new Date('2026-12-16T16:00:00Z'),
        deletedAt: new Date('2026-12-16T17:00:00Z'),
      },
    ]);
    queries.length = 0;
    const events = await recentEvents(db, 3, now);
    expect(queries).toHaveLength(1);
    expect(events.map((event) => event.key)).toEqual([
      `effort:${liveEffort}`,
      `activity-completed:${liveActivity}`,
      'reply:live-pending',
      'reply:live-rejected',
      'reply:live-accepted',
      'status:live-status',
      'job:live',
      `activity-scheduled:${liveActivity}`,
    ]);
    const effort = events.find((event) => event.key === `effort:${liveEffort}`);
    expect(effort).toMatchObject({
      label: 'Effort added', detail: 'Effort Co · Engineer', day: '2026-12-16', time: '16:00',
    });
    expect(effort?.href).toBe('/analytics/efforts?month=2026-12');
    expect(events.find((event) => event.key === `activity-completed:${liveActivity}`)?.label).toBe('Completed Follow-up');
    expect(events.find((event) => event.key === `activity-scheduled:${liveActivity}`)?.label).toBe('Scheduled Follow-up');
    expect(events.find((event) => event.key === 'reply:live-accepted')).toMatchObject({
      label: 'Reply filed: Application received', status: 'applied',
    });
    expect(events.find((event) => event.key === 'reply:live-rejected')).toMatchObject({
      label: 'Reply filed: Rejection', status: 'rejected',
    });
    expect(events.find((event) => event.key === `effort:${liveEffort}`)).not.toHaveProperty('status');
    expect(JSON.stringify(events)).not.toMatch(/deleted|ignored|Gone Effort|Private subject|private excerpt/);
  });

  describe('application streak', () => {
    const now = new Date('2026-12-16T09:00:00Z');
    const sent = async (company: string, at: Date, status: 'applied' | 'interviewing' | 'saved' = 'applied') =>
      (await addJob(db, { ...blank, company, title: 'Developer', appliedAt: at }, status, now)).id;

    it('is empty with no applications, in one query, and says nothing', async () => {
      queries.length = 0;
      expect(await applicationStreak(db, now)).toEqual({ days: 0, extendedToday: false });
      expect(queries).toHaveLength(1);
    });

    it('counts today only as one day and ignores unsent statuses', async () => {
      await sent('Today Co', dayMoment('2026-12-16', now));
      await db.insert(schema.jobs).values({
        id: 'unsent-with-date', company: 'Unsent Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
        status: 'saved', notes: '', appliedAt: dayMoment('2026-12-16', now),
        createdAt: now, updatedAt: now,
      });
      queries.length = 0;
      expect(await applicationStreak(db, now)).toEqual({ days: 1, extendedToday: true });
      expect(queries).toHaveLength(1);
    });

    it('stops at a gap', async () => {
      await sent('Today Co', dayMoment('2026-12-16', now));
      await sent('Yesterday Co', dayMoment('2026-12-15', now));
      await sent('Gap Co', dayMoment('2026-12-13', now));
      await sent('Older Co', dayMoment('2026-12-12', now));
      expect(await applicationStreak(db, now)).toEqual({ days: 2, extendedToday: true });
    });

    it('counts up to yesterday before today has an application', async () => {
      const morning = new Date('2026-12-16T07:00:00Z');
      await sent('Yesterday Co', dayMoment('2026-12-15', morning));
      await sent('Two days Co', dayMoment('2026-12-14', morning));
      await sent('Three days Co', dayMoment('2026-12-13', morning));
      await sent('Four days Co', dayMoment('2026-12-12', morning));
      expect(await applicationStreak(db, morning)).toEqual({ days: 4, extendedToday: false });
    });

    it('ignores deleted jobs', async () => {
      await sent('Today Co', dayMoment('2026-12-16', now));
      const deleted = await sent('Deleted Co', dayMoment('2026-12-15', now));
      await deleteJob(db, deleted);
      expect(await applicationStreak(db, now)).toEqual({ days: 1, extendedToday: true });
    });

    it('counts consecutive days across a daylight-saving change', async () => {
      const spring = new Date('2026-03-30T12:00:00Z');
      await sent('Friday Co', dayMoment('2026-03-27', spring));
      await sent('Saturday Co', dayMoment('2026-03-28', spring));
      // 00:30 in Berlin on the spring-forward day, and 00:30 the morning after it.
      await sent('Sunday Co', new Date('2026-03-28T23:30:00Z'));
      await sent('Monday Co', new Date('2026-03-29T22:30:00Z'));
      expect(await applicationStreak(db, spring)).toEqual({ days: 4, extendedToday: true });
    });
  });

  it('saves and resets the Home layout in instance settings', async () => {
    const layout = { widgets: [{ id: 'events' as const, on: false }], range: 7 as const };
    expect(await saveHomeLayout(db, layout)).toMatchObject({ ok: true, layout: { range: 7 } });
    expect((await homeLayout(db)).widgets[0]).toEqual({ id: 'events', on: false });
    expect(await saveHomeLayout(db, null)).toMatchObject({ ok: false });
    expect(await resetHomeLayout(db)).toMatchObject({ ok: true, layout: { range: 3 } });
    expect((await homeLayout(db)).widgets).toEqual(defaultHomeLayout().widgets);
    expect((await homeLayout(db)).widgets.every((widget) => widget.on === DEFAULT_HOME_WIDGETS[widget.id])).toBe(true);
  });
});
