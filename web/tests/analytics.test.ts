import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ATS_HOSTS } from '@shared/job';
import { addJob, deleteJob, getJob, markNoResponses, setStatus } from '@/lib/jobs';
import {
  analytics, defaultRange, durationLabel, OTHER_SOURCE, rangeLabel, rangePresets, resolveRange,
  stageDurations, stageSpans, weekDays, weekJobs, weekLabel, weekStarts,
} from '@/lib/analytics';
import * as schema from '@/lib/db/schema';
import { testDatabase } from './fixtures/database';

const queries: string[] = [];
const db = testDatabase(queries);

const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
const add = async (company: string, appliedAt: Date | null, status: 'applied' | 'saved' = appliedAt ? 'applied' : 'saved') =>
  (await addJob(db, { ...blank, company, appliedAt }, status)).id;
/** An application sent on 2 Dec with the source exactly as sync or the web form stores it. */
const addFrom = async (source: string, company: string, appliedAt = new Date('2026-12-02T09:00:00Z')) => {
  const id = await add(company, appliedAt);
  await db.update(schema.jobs).set({ source }).where(eq(schema.jobs.id, id));
  return id;
};
const december = { from: '2026-12-01', to: '2026-12-31' };

describe('analytics range', () => {
  const now = new Date('2026-12-13T10:00:00Z');

  it('defaults to the twelve weeks ending today, Monday first', () => {
    expect(defaultRange(now)).toEqual({ from: '2026-09-21', to: '2026-12-13' });
  });

  it('accepts a valid range, clamps the future end and shortens a year-long range', () => {
    expect(resolveRange('2026-12-01', '2026-12-10', now)).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(resolveRange('2026-12-01', '2030-01-01', now)).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(resolveRange('2020-01-01', '2026-12-13', now)).toEqual({ from: '2025-12-12', to: '2026-12-13' });
  });

  it.each([
    ['a missing date', undefined, undefined],
    ['a day that does not exist', '2026-02-30', '2026-03-01'],
    ['a non-date', 'yesterday', '2026-12-13'],
    ['the dates reversed', '2026-12-10', '2026-12-01'],
  ])('falls back to the default for %s', (_, from, to) => {
    expect(resolveRange(from, to, now)).toEqual({ from: '2026-09-21', to: '2026-12-13' });
  });

  it('offers quick ranges of whole weeks ending today, none long enough to be shortened', () => {
    expect(rangePresets(now)).toEqual([
      { label: '4 weeks', from: '2026-11-16', to: '2026-12-13' },
      { label: '12 weeks', ...defaultRange(now) },
      { label: '6 months', from: '2026-06-15', to: '2026-12-13' },
      { label: '1 year', from: '2025-12-15', to: '2026-12-13' },
    ]);
    for (const { from, to } of rangePresets(now)) expect(resolveRange(from, to, now)).toEqual({ from, to });
  });

  it('cuts an edge week to the days inside the range', () => {
    const range = { from: '2026-12-02', to: '2026-12-16' };
    expect(weekDays('2026-11-30', range)).toEqual({ from: '2026-12-02', to: '2026-12-06' });
    expect(weekDays('2026-12-07', range)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(weekDays('2026-12-14', range)).toEqual({ from: '2026-12-14', to: '2026-12-16' });
  });

  it('draws every week between the first and last, including empty ones', () => {
    expect(weekStarts({ from: '2026-11-25', to: '2026-12-13' })).toEqual([
      '2026-11-23', '2026-11-30', '2026-12-07',
    ]);
  });

  it('labels the range and a week without repeating the year', () => {
    expect(rangeLabel({ from: '2026-09-21', to: '2026-12-13' })).toBe('21 Sept – 13 Dec 2026');
    expect(rangeLabel({ from: '2026-12-23', to: '2027-01-05' })).toBe('23 Dec 2026 – 5 Jan 2027');
    expect(weekLabel('2026-12-07', 2026)).toBe('7 Dec');
    expect(weekLabel('2026-12-28', 2027)).toBe('28 Dec 2026');
  });
});

describe('analytics data', () => {
  it('buckets applications into local weeks within the chosen days', async () => {
    // 23:59 Sunday 6 Dec in Berlin, outside the range.
    await add('Sunday night', new Date('2026-12-06T22:59:59Z'));
    // 00:30 Monday 7 Dec in Berlin, on the range's first day.
    await add('Monday midnight', new Date('2026-12-06T23:30:00Z'));
    // 23:59 Sunday 20 Dec in Berlin, the last day of the range.
    await add('Last minute', new Date('2026-12-20T22:59:59Z'));
    // 00:30 Monday 21 Dec in Berlin, just after the range.
    await add('After the range', new Date('2026-12-20T23:30:00Z'));

    const result = await analytics(db, { from: '2026-12-07', to: '2026-12-20' });

    expect(result.weeks).toEqual([
      { week: '2026-12-07', count: 1, heard: 0, interviewing: 0 },
      { week: '2026-12-14', count: 1, heard: 0, interviewing: 0 },
    ]);
    expect(result.sent).toBe(2);
  });

  it('keeps local weeks across the autumn clock change', async () => {
    // Sunday 25 Oct 23:30 Berlin time, then Monday 26 Oct 00:30 after the clocks went back.
    await add('Sunday in CEST', new Date('2026-10-25T22:30:00Z'));
    await add('Monday in CET', new Date('2026-10-25T23:30:00Z'));

    const result = await analytics(db, { from: '2026-10-19', to: '2026-11-01' });

    expect(result.weeks).toMatchObject([
      { week: '2026-10-19', count: 1 },
      { week: '2026-10-26', count: 1 },
    ]);
  });

  it('counts each job once from its history, including jobs now rejected and deleted or unsent jobs not at all', async () => {
    // Interviewed, then rejected: still an interview and still heard back.
    const rejected = await add('Rejected later', new Date('2026-12-01T09:00:00Z'));
    await setStatus(db, rejected, 'interviewing', new Date('2026-12-03T09:00:00Z'));
    await setStatus(db, rejected, 'rejected', new Date('2026-12-10T09:00:00Z'));

    // Went straight to offer.
    const offer = await add('Offered', new Date('2026-12-02T09:00:00Z'));
    await setStatus(db, offer, 'offer', new Date('2026-12-08T09:00:00Z'));
    // A repeated event must not count the job twice.
    await db.insert(schema.statusEvents).values({ id: 'repeat-offer', jobId: offer, status: 'offer', at: new Date('2026-12-09T09:00:00Z') });

    // Sent, still waiting.
    await add('Silent', new Date('2026-12-04T09:00:00Z'));

    // Sent before the range, so it is not part of this range's cohort.
    const older = await add('Older interview', new Date('2026-11-01T09:00:00Z'));
    await setStatus(db, older, 'interviewing', new Date('2026-11-05T09:00:00Z'));

    const deleted = await add('Deleted', new Date('2026-12-05T09:00:00Z'));
    await deleteJob(db, deleted);
    await add('Unsent', null, 'saved');

    const result = await analytics(db, { from: '2026-12-01', to: '2026-12-31' });

    expect(result).toMatchObject({ sent: 3, heard: 2, interviewing: 2, offers: 1 });
    // Where the same three stand now, not how far they ever got.
    expect(result.outcomes).toEqual({ waiting: 1, noResponse: 0, interviewing: 0, offer: 1, rejected: 1, withdrawn: 0 });
    expect(result.summary).toEqual({ responseRate: 2 / 3, interviewRate: 2 / 3, active: 1, perWeek: 3 / result.weeks.length });
  });

  it('puts each week\'s replies with the applications sent that week', async () => {
    const early = await add('Early', new Date('2026-12-01T09:00:00Z'));
    // The reply arrives two weeks later and still belongs to the week the application went out.
    await setStatus(db, early, 'interviewing', new Date('2026-12-16T09:00:00Z'));
    const turnedDown = await add('Turned down', new Date('2026-12-02T09:00:00Z'));
    await setStatus(db, turnedDown, 'rejected', new Date('2026-12-03T09:00:00Z'));
    await add('Silent', new Date('2026-12-09T09:00:00Z'));

    const result = await analytics(db, { from: '2026-11-30', to: '2026-12-20' });

    expect(result.weeks).toEqual([
      { week: '2026-11-30', count: 2, heard: 2, interviewing: 1 },
      { week: '2026-12-07', count: 1, heard: 0, interviewing: 0 },
      { week: '2026-12-14', count: 0, heard: 0, interviewing: 0 },
    ]);
    expect(result.summary.perWeek).toBe(1);
  });

  it('splits current standing so that the parts add up to what was sent', async () => {
    const stands = ['applied', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const;
    for (const [index, status] of stands.entries()) {
      const id = await add(`Job ${index}`, new Date('2026-12-02T09:00:00Z'));
      if (status !== 'applied') await setStatus(db, id, status, new Date('2026-12-04T09:00:00Z'));
    }

    const result = await analytics(db, december);

    expect(result.outcomes).toEqual({ waiting: 2, noResponse: 0, interviewing: 1, offer: 1, rejected: 1, withdrawn: 1 });
    expect(Object.values(result.outcomes).reduce((sum, count) => sum + count, 0)).toBe(result.sent);
    expect(result.summary.active).toBe(3);
  });

  it('puts a no-response closure in its own outcome, never as waiting, answered or rejected', async () => {
    await add('Still waiting', new Date('2026-12-02T09:00:00Z'));
    const closed = await add('Closed silently', new Date('2026-12-03T09:00:00Z'));
    await markNoResponses(db, [closed], new Date('2026-12-10T09:00:00Z'));

    const result = await analytics(db, december);

    expect(result.outcomes).toEqual({ waiting: 1, noResponse: 1, interviewing: 0, offer: 0, rejected: 0, withdrawn: 0 });
    expect(result).toMatchObject({ sent: 2, heard: 0, interviewing: 0, offers: 0 });
    expect(result.summary).toMatchObject({ responseRate: 0, interviewRate: 0, active: 1 });
    expect(Object.values(result.outcomes).reduce((sum, count) => sum + count, 0)).toBe(result.sent);
  });

  it('groups sources by job board or ATS, from a stored name or a hostname', async () => {
    const offered = await addFrom('Greenhouse', 'Extension Greenhouse');
    await setStatus(db, offered, 'offer', new Date('2026-12-05T09:00:00Z'));
    await addFrom('boards.greenhouse.io', 'Web Greenhouse');
    await addFrom('job-boards.eu.greenhouse.io', 'EU Greenhouse');
    await addFrom('LinkedIn', 'Extension LinkedIn');
    const rejected = await addFrom('de.linkedin.com', 'Web LinkedIn');
    await setStatus(db, rejected, 'rejected', new Date('2026-12-05T09:00:00Z'));
    await addFrom('jobs.lever.co', 'Web Lever');
    await addFrom('careers.acme.example', 'Company page');
    await addFrom('', 'By hand');
    // A lookalike domain is not the job board.
    await addFrom('notlever.co', 'Lookalike');
    const deleted = await addFrom('Lever', 'Deleted Lever');
    await deleteJob(db, deleted);
    await addFrom('Lever', 'Out of range', new Date('2026-11-02T09:00:00Z'));

    const result = await analytics(db, december);

    expect(result.sources).toEqual([
      { source: OTHER_SOURCE, sent: 3, heard: 0, interviewing: 0 },
      { source: 'Greenhouse', sent: 3, heard: 1, interviewing: 1 },
      { source: 'LinkedIn', sent: 2, heard: 1, interviewing: 0 },
      { source: 'Lever', sent: 1, heard: 0, interviewing: 0 },
    ].sort((a, b) => b.sent - a.sent || a.source.localeCompare(b.source)));
  });

  it('keeps every job board and ATS the extension can name as its own source', async () => {
    for (const [index, { name }] of ATS_HOSTS.entries()) await addFrom(name, `Company ${index}`);

    const result = await analytics(db, december);

    expect(result.sources.map((source) => source.source).sort()).toEqual(ATS_HOSTS.map(({ name }) => name).sort());
  });

  it('measures local calendar days to the first confirmed response', async () => {
    const reply = async (company: string, sent: string, ...events: [status: 'interviewing' | 'offer' | 'rejected', at: string][]) => {
      const id = await add(company, new Date(sent));
      for (const [status, at] of events) await setStatus(db, id, status, new Date(at));
      return id;
    };
    // 23:30 to 00:30 in Berlin is one calendar day, though only an hour passed.
    await reply('Overnight', '2026-12-01T22:30:00Z', ['rejected', '2026-12-01T23:30:00Z']);
    // The first response counts, not the later offer.
    await reply('Two stages', '2026-12-02T09:00:00Z', ['interviewing', '2026-12-05T09:00:00Z'], ['offer', '2026-12-20T09:00:00Z']);
    await reply('Slow', '2026-12-02T09:00:00Z', ['rejected', '2026-12-12T09:00:00Z']);
    // Dated before the application: no wait can be read from it.
    await reply('Backdated', '2026-12-10T09:00:00Z', ['interviewing', '2026-12-04T09:00:00Z']);
    await add('Silent', new Date('2026-12-03T09:00:00Z'));
    const deleted = await reply('Deleted', '2026-12-02T09:00:00Z', ['rejected', '2026-12-30T09:00:00Z']);
    await deleteJob(db, deleted);

    const result = await analytics(db, december);

    expect(result.firstResponse).toEqual({ count: 3, medianDays: 3, averageDays: 14 / 3 });
  });

  it('takes the middle of an even number of waits', async () => {
    for (const [index, at] of ['2026-12-04T09:00:00Z', '2026-12-09T09:00:00Z'].entries()) {
      const id = await add(`Job ${index}`, new Date('2026-12-02T09:00:00Z'));
      await setStatus(db, id, 'rejected', new Date(at));
    }

    expect((await analytics(db, december)).firstResponse).toEqual({ count: 2, medianDays: 4.5, averageDays: 4.5 });
  });

  it('drops a job moved back to unsent, as Today does', async () => {
    const id = await add('Sent then pulled', new Date('2026-12-02T09:00:00Z'));
    expect(await analytics(db, { from: '2026-12-01', to: '2026-12-31' })).toMatchObject({ sent: 1 });
    await setStatus(db, id, 'saved');
    expect((await getJob(db, id))!.job.appliedAt).toBeNull();
    expect(await analytics(db, { from: '2026-12-01', to: '2026-12-31' })).toMatchObject({ sent: 0, heard: 0 });
  });

  it('averages completed stage spans across several status changes, never the running one', async () => {
    const first = await add('First', new Date('2026-12-01T09:00:00Z'));
    await setStatus(db, first, 'interviewing', new Date('2026-12-11T09:00:00Z'));
    await setStatus(db, first, 'offer', new Date('2026-12-15T09:00:00Z'));

    const second = await add('Second', new Date('2026-12-01T09:00:00Z'));
    await setStatus(db, second, 'rejected', new Date('2026-12-03T09:00:00Z'));

    // One status only: the stage is still running, so it contributes no span.
    await add('Running', new Date('2026-12-02T09:00:00Z'));

    const result = await analytics(db, { from: '2026-12-01', to: '2026-12-31' });

    expect(result.stages).toEqual([
      { status: 'applied', days: 6, spans: 2 },
      { status: 'interviewing', days: 4, spans: 1 },
    ]);
  });

  it('leaves undated response events out of response-time figures and stage spans, while counting their status', async () => {
    const noDate = await add('Undated response', new Date('2026-12-01T09:00:00Z'));
    await setStatus(db, noDate, 'rejected', new Date('2026-12-10T09:00:00Z'));
    await db.update(schema.statusEvents).set({ undated: true })
      .where(and(eq(schema.statusEvents.jobId, noDate), eq(schema.statusEvents.status, 'rejected')));
    const dated = await add('Dated response', new Date('2026-12-02T09:00:00Z'));
    await setStatus(db, dated, 'rejected', new Date('2026-12-05T09:00:00Z'));
    // A span that starts on an undated event is left out too, and the middle event in the middle breaks both neighbours.
    const middle = await add('Middle undated', new Date('2026-12-01T09:00:00Z'));
    await setStatus(db, middle, 'interviewing', new Date('2026-12-03T09:00:00Z'));
    await setStatus(db, middle, 'offer', new Date('2026-12-06T09:00:00Z'));
    await db.update(schema.statusEvents).set({ undated: true })
      .where(and(eq(schema.statusEvents.jobId, middle), eq(schema.statusEvents.status, 'interviewing')));

    const result = await analytics(db, december);
    expect(result).toMatchObject({ sent: 3, heard: 3, interviewing: 1, offers: 1 });
    expect(result.outcomes).toMatchObject({ rejected: 2, offer: 1 });
    expect(result.firstResponse).toEqual({ count: 2, medianDays: 4, averageDays: 4 });
    expect(result.stages).toEqual([{ status: 'applied', days: 3, spans: 1 }]);
  });

  it('orders stages by the pipeline, not alphabetically', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Pipeline', appliedAt: null,
    }, 'saved', new Date('2026-12-01T09:00:00Z'))).id;
    await setStatus(db, id, 'applied', new Date('2026-12-02T09:00:00Z'));
    await setStatus(db, id, 'interviewing', new Date('2026-12-03T09:00:00Z'));

    const result = await analytics(db, { from: '2026-12-02', to: '2026-12-31' });
    expect(result.stages.map((stage) => stage.status)).toEqual(['saved', 'applied']);
  });

  it('derives one job’s stage durations from its timeline, averaging a repeated stage', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9));
    const events = [
      { id: 'a', status: 'applied' as const, at: at(1) },
      { id: 'b', status: 'interviewing' as const, at: at(6) },
      { id: 'c', status: 'applied' as const, at: at(11) },
      { id: 'd', status: 'offer' as const, at: at(14) },
    ];

    expect(stageSpans(events)).toEqual([
      { status: 'applied', from: at(1), to: at(6), days: 5 },
      { status: 'interviewing', from: at(6), to: at(11), days: 5 },
      { status: 'applied', from: at(11), to: at(14), days: 3 },
    ]);
    expect(stageDurations(events)).toEqual([
      { status: 'applied', days: 4, spans: 2 },
      { status: 'interviewing', days: 5, spans: 1 },
    ]);
    expect([durationLabel(0.25), durationLabel(1), durationLabel(1.44), durationLabel(12.6), durationLabel(23)])
      .toEqual(['6 hours', '1 day', '1.4 days', '13 days', '23 days']);
  });

  it('drops a stage span that starts or ends on an undated event on the job timeline', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9));
    const events = [
      { id: 'a', status: 'applied' as const, at: at(1) },
      { id: 'b', status: 'interviewing' as const, at: at(3), undated: true },
      { id: 'c', status: 'offer' as const, at: at(5) },
    ];
    expect(stageSpans(events)).toEqual([]);
    expect(stageDurations(events)).toEqual([]);
    expect(stageSpans([
      { id: 'a', status: 'applied' as const, at: at(1) },
      { id: 'b', status: 'rejected' as const, at: at(4), undated: true },
    ])).toEqual([]);
  });

  it.each([
    ['a-applied', 'z-rejected'],
    ['z-applied', 'a-rejected'],
  ])('orders same-instant status events by lifecycle before id in time in stage (%s, %s)', async (appliedId, rejectedId) => {
    const at = new Date('2026-12-02T09:00:00Z');
    const next = new Date('2026-12-03T09:00:00Z');
    const id = await add(`Tie stages ${appliedId}`, at);
    await db.delete(schema.statusEvents).where(eq(schema.statusEvents.jobId, id));
    await db.insert(schema.statusEvents).values([
      { id: rejectedId, jobId: id, status: 'rejected', at },
      { id: appliedId, jobId: id, status: 'applied', at },
      { id: `next-${appliedId}`, jobId: id, status: 'offer', at: next },
    ]);

    const result = await analytics(db, { from: '2026-12-01', to: '2026-12-31' });
    expect(result.stages).toContainEqual({ status: 'applied', days: 0, spans: 1 });
    expect(result.stages).toContainEqual({ status: 'rejected', days: 1, spans: 1 });

    expect(stageSpans((await getJob(db, id))!.events.map((event) => ({ ...event }))))
      .toEqual([
        { status: 'applied', from: at, to: at, days: 0 },
        { status: 'rejected', from: at, to: next, days: 1 },
      ]);
  });

  it('opens the exact jobs counted in one week, including range edges', async () => {
    const inWeek = await add('Monday', new Date('2026-12-07T09:00:00Z'));
    const sunday = await add('Sunday', new Date('2026-12-13T20:00:00Z'));
    const nextWeek = await add('Next Monday', new Date('2026-12-14T09:00:00Z'));
    const gone = await add('Gone', new Date('2026-12-08T09:00:00Z'));
    await deleteJob(db, gone);
    await add('Unsent', null, 'saved');

    const week = await weekJobs(db, { from: '2026-12-07', to: '2026-12-20' }, '2026-12-07');
    expect(week.map((job) => job.id)).toEqual([inWeek, sunday]);
    expect(week[0]).toMatchObject({ company: 'Monday', status: 'applied' });

    // A range that starts inside the week counts only its own days, like the bar does.
    const clipped = await weekJobs(db, { from: '2026-12-12', to: '2026-12-20' }, '2026-12-07');
    expect(clipped.map((job) => job.id)).toEqual([sunday]);
    expect(nextWeek).not.toBe(sunday);
  });

  it('answers an empty range with zero weeks and no conversions', async () => {
    const result = await analytics(db, { from: '2026-12-07', to: '2026-12-20' });
    expect(result).toEqual({
      weeks: [
        { week: '2026-12-07', count: 0, heard: 0, interviewing: 0 },
        { week: '2026-12-14', count: 0, heard: 0, interviewing: 0 },
      ],
      sent: 0, heard: 0, interviewing: 0, offers: 0,
      outcomes: { waiting: 0, noResponse: 0, interviewing: 0, offer: 0, rejected: 0, withdrawn: 0 },
      sources: [],
      stages: [],
      firstResponse: { count: 0, medianDays: null, averageDays: null },
      summary: { responseRate: 0, interviewRate: 0, active: 0, perWeek: 0 },
    });
  });

  it('reads the page in two aggregate queries without job prose or email columns', async () => {
    const id = await add('Acme', new Date('2026-12-08T09:00:00Z'));
    await setStatus(db, id, 'interviewing', new Date('2026-12-09T09:00:00Z'));
    queries.length = 0;

    await analytics(db, { from: '2026-12-07', to: '2026-12-13' });

    expect(queries).toHaveLength(2);
    const main = queries.find((query) => query.includes('grouping sets'))!;
    expect(main).toMatch(/^select to_char\(.*?, "source_name", count\(\*\)::int/s);
    // Stored sources are named once per distinct value, in SQL, and only the name is selected.
    // Naming every row instead took 1.6s on 20k seeded Postgres.
    expect(main).toMatch(/then \$\d+::text\s+else \$\d+::text end as "source_name" from "jobs" where .*? group by "jobs"\."source"\) "named"/s);
    expect(main).toMatch(/group by grouping sets \(\(1\), \(2\), \(\)\)$/);
    // The no-response closure is counted in SQL alongside the other current outcomes.
    expect(main).toMatch(/no_response_at/);
    // Conversions come from one grouped pass over the status history joined to the cohort,
    // not an EXISTS probe per job per conversion (13x slower on 20k seeded Postgres).
    expect(main).toMatch(/left join \(select "job_id", bool_or\("status_events"\."status" in \(\$\d+(, \$\d+)*\)\) as "heard"/);
    expect(main).toMatch(/group by "status_events"\."job_id"/);
    expect(main).not.toMatch(/exists \(/i);
    expect(queries.join('\n')).not.toMatch(/"(notes|url|url_key|location|excerpt|subject|revision|company|title|posting_text)"/);

    const stages = queries.find((query) => query.includes('lead('))!;
    expect(stages).toMatch(/lead\("status_events"\."at"\) over/);
    expect(stages).toMatch(/avg\(extract\(epoch from "next_at" - "at"\)\)/);
    expect(stages).toMatch(/where "next_at" is not null/);
  });
});
