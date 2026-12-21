import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { ATS_HOSTS } from '@shared/job';
import type { Status } from '@shared/types';
import { STATUSES, compareStatusEvents } from '@shared/types';
import type { Db } from './db';
import { jobs, statusEvents } from './db/schema';
import { calendarDay, dayOf, timeZone } from './dates';
import { statusEventRank } from './status-event-order';
import type { StageAverage } from './stages';

export { durationLabel } from './stages';
export type { StageAverage } from './stages';

const DAY = 86_400_000;
/** The longest range the page will draw, so an old bookmark cannot ask for years of buckets. */
const MAX_DAYS = 366;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** First and last calendar day of the range, both in the owner's time zone, as 2026-12-07. */
export interface AnalyticsRange {
  from: string;
  to: string;
}

export interface WeekPoint {
  /** Monday of the week, as 2026-12-07. */
  week: string;
  /** Applications sent that week, inside the range. */
  count: number;
  /** Of those, the ones that ever reached interviewing, offer or rejected. */
  heard: number;
  /** Of those, the ones that ever reached interviewing or offer. */
  interviewing: number;
}

export interface SourcePoint {
  /** A known job board or ATS, `Email`, or `OTHER_SOURCE`. */
  source: string;
  sent: number;
  heard: number;
  interviewing: number;
}

export interface Analytics {
  weeks: WeekPoint[];
  /** Applications sent inside the range. The denominator for every conversion below. */
  sent: number;
  /** Jobs that ever reached interviewing, offer or rejected. */
  heard: number;
  /** Jobs that ever reached interviewing or offer. */
  interviewing: number;
  offers: number;
  /** Where the same jobs stand now. The six add up to `sent`. */
  outcomes: {
    waiting: number;
    noResponse: number;
    interviewing: number;
    offer: number;
    rejected: number;
    withdrawn: number;
  };
  /** Most applications first. */
  sources: SourcePoint[];
  /** Mean days in each completed stage across the range's cohort, in pipeline order. */
  stages: StageAverage[];
  /** Calendar days from the date sent to the first confirmed interview, offer or rejection. */
  firstResponse: { count: number; medianDays: number | null; averageDays: number | null };
  summary: {
    /** 0 to 1. */
    responseRate: number;
    /** 0 to 1. */
    interviewRate: number;
    /** Sent and still open: waiting or interviewing. */
    active: number;
    /** Applications sent per week in `weeks`, the chart's average. */
    perWeek: number;
  };
}

/** Every source that is not a known job board or ATS: company career pages and jobs added by hand. */
export const OTHER_SOURCE = 'Direct / Other';

/** The jobs counted in one week, for the chart's click-through. */
export interface WeekJob {
  id: string;
  company: string;
  title: string;
  status: Status;
  source: string;
  appliedAt: Date;
}

const dayNumber = (day: string) => Math.floor(calendarDay(day).getTime() / DAY);
const isoDay = (number: number) => new Date(number * DAY).toISOString().slice(0, 10);

/** The Monday of the week a calendar day falls in. Weeks are Monday to Sunday, as on Today. */
export const weekStart = (day: string) => isoDay(dayNumber(day) - ((dayNumber(day) + 3) % 7));

const isDay = (value: string | undefined): value is string => {
  if (!value || !ISO_DAY.test(value)) return false;
  const parsed = calendarDay(value).getTime();
  // Date.parse rolls 2026-02-30 into March; a round trip catches that.
  return Number.isFinite(parsed) && isoDay(Math.floor(parsed / DAY)) === value;
};

/** The last `count` weeks, ending today: the current week and the full weeks before it. */
function lastWeeks(count: number, now: Date): AnalyticsRange {
  const today = dayOf(now);
  return { from: isoDay(dayNumber(weekStart(today)) - (count - 1) * 7), to: today };
}

/** Twelve weeks, ending today. */
export const defaultRange = (now = new Date()) => lastWeeks(12, now);

const PRESETS = [
  { label: '4 weeks', weeks: 4 },
  { label: '12 weeks', weeks: 12 },
  { label: '6 months', weeks: 26 },
  { label: '1 year', weeks: 52 },
];

/** The quick ranges offered beside the date fields. */
export const rangePresets = (now = new Date()) =>
  PRESETS.map(({ label, weeks }) => ({ label, ...lastWeeks(weeks, now) }));

/**
 * Reads `from` and `to` from the URL. Anything unusable falls back to the default range rather than
 * drawing a half-valid chart; a future end date stops at today and a range longer than a year is
 * shortened to its last year.
 */
export function resolveRange(from?: string, to?: string, now = new Date()): AnalyticsRange {
  const fallback = defaultRange(now);
  if (!isDay(from) || !isDay(to) || from > to) return fallback;

  const today = dayOf(now);
  const to_ = to > today ? today : to;
  if (from > to_) return fallback;

  const from_ = dayNumber(to_) - dayNumber(from) > MAX_DAYS
    ? isoDay(dayNumber(to_) - MAX_DAYS)
    : from;
  return { from: from_, to: to_ };
}

/** Every Monday from the week of `from` to the week of `to`, including weeks with no applications. */
export function weekStarts({ from, to }: AnalyticsRange): string[] {
  const weeks: string[] = [];
  for (let week = dayNumber(weekStart(from)), last = dayNumber(weekStart(to)); week <= last; week += 7) {
    weeks.push(isoDay(week));
  }
  return weeks;
}

/** The days of a week that fall inside the range: an edge week can be shorter than seven. */
export function weekDays(week: string, { from, to }: AnalyticsRange): AnalyticsRange {
  const sunday = isoDay(dayNumber(week) + 6);
  return { from: week < from ? from : week, to: sunday > to ? to : sunday };
}

const shortDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const fullDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

const asUtc = calendarDay;

/** "21 Sept – 13 Dec 2026", with the year only where it is needed. */
export function rangeLabel({ from, to }: AnalyticsRange): string {
  const a = asUtc(from);
  const b = asUtc(to);
  if (from === to) return fullDay.format(a);
  return a.getUTCFullYear() === b.getUTCFullYear()
    ? `${shortDay.format(a)} – ${fullDay.format(b)}`
    : `${fullDay.format(a)} – ${fullDay.format(b)}`;
}

/** A week's label in the chart. The year appears only when the week is outside the end date's year. */
export function weekLabel(week: string, endYear: number): string {
  const date = asUtc(week);
  return date.getUTCFullYear() === endYear ? shortDay.format(date) : fullDay.format(date);
}

/**
 * Stored sources are ATS names (the extension), hostnames (added on the web) or empty. Only the
 * names listed here leave the database, so the page never reads a stored source.
 */
const sourceName = sql<string>`case
  ${sql.join(
    [...ATS_HOSTS, { name: 'Email', pattern: '^email$' }].map(({ name, pattern }) =>
      sql`when lower(${jobs.source}) = lower(${name}) or lower(${jobs.source}) ~ ${pattern} then ${name}::text`),
    sql` `,
  )}
  else ${OTHER_SOURCE}::text end`;

/**
 * One aggregate read. GROUPING SETS answers three questions in one pass over the cohort: a row per
 * local week, a row per source and one row of totals. Deleted jobs and jobs that were never sent (no
 * `applied_at`) stay out. Conversions count a job once, from its status history, so a job that is
 * rejected today still counts as interviewed. The history is aggregated in one grouped pass and
 * joined to the cohort rather than probed with an EXISTS per conversion per job.
 *
 * Sources are named once per distinct stored value and joined back. Naming every row took 1.6s on
 * 20k seeded Postgres: there are more host patterns than its regex cache holds, so each one was
 * compiled again for each job.
 */
export async function analytics(db: Db, range: AnalyticsRange, zone = timeZone): Promise<Analytics> {
  const start = sql`(${range.from}::date::timestamp at time zone ${zone})`;
  const end = sql`((${range.to}::date + 1)::timestamp at time zone ${zone})`;
  const cohort = and(
    isNull(jobs.deletedAt),
    isNotNull(jobs.appliedAt),
    sql`${jobs.appliedAt} >= ${start}`,
    sql`${jobs.appliedAt} < ${end}`,
  );
  const week = sql<string | null>`to_char(date_trunc('week', ${jobs.appliedAt} at time zone ${zone}), 'YYYY-MM-DD')`;
  const among = (...statuses: string[]) =>
    sql`${statusEvents.status} in (${sql.join(statuses.map((status) => sql`${status}`), sql`, `)})`;
  const reached = (...statuses: string[]) => sql<boolean>`bool_or(${among(...statuses)})`;
  const history = db.select({
    jobId: statusEvents.jobId,
    heard: reached('interviewing', 'offer', 'rejected').as('heard'),
    interviewing: reached('interviewing', 'offer').as('interviewing'),
    offers: reached('offer').as('offers'),
    // An undated response has no known instant, so it is left out of the wait to first response.
    repliedAt: sql<Date>`min(${statusEvents.at}) filter (where ${among('interviewing', 'offer', 'rejected')} and ${statusEvents.undated} = false)`
      .as('replied_at'),
  })
    .from(statusEvents)
    .groupBy(statusEvents.jobId)
    .as('history');
  const named = db.select({
    raw: sql<string>`${jobs.source}`.as('raw_source'),
    name: sql<string>`${sourceName}`.as('source_name'),
  })
    .from(jobs)
    .where(cohort)
    .groupBy(jobs.source)
    .as('named');

  const tally = (condition: unknown) => sql<number>`count(*) filter (where ${condition})::int`;
  const now = (status: string) => tally(sql`${jobs.status} = ${status}`);
  // Null without a reply. A date sent corrected to after the reply would give a negative wait.
  const wait = sql`((${history.repliedAt} at time zone ${zone})::date - (${jobs.appliedAt} at time zone ${zone})::date)`;

  // Time in a stage is the gap between one status and the next on the same job; the last status
  // has no end yet, so only completed spans are averaged. Derived, never stored.
  const spans = db.select({
    status: statusEvents.status,
    at: statusEvents.at,
    undated: statusEvents.undated,
    next: sql<Date | null>`lead(${statusEvents.at}) over (
      partition by ${statusEvents.jobId} order by ${statusEvents.at}, ${statusEventRank(statusEvents.status)}, ${statusEvents.id}
    )`.as('next_at'),
    nextUndated: sql<boolean | null>`lead(${statusEvents.undated}) over (
      partition by ${statusEvents.jobId} order by ${statusEvents.at}, ${statusEventRank(statusEvents.status)}, ${statusEvents.id}
    )`.as('next_undated'),
  })
    .from(statusEvents)
    .innerJoin(jobs, eq(jobs.id, statusEvents.jobId))
    .where(cohort)
    .as('spans');

  const [rows, stageRows] = await Promise.all([
    db.select({
      week,
      source: sql<string | null>`${named.name}`,
      sent: sql<number>`count(*)::int`,
      heard: tally(history.heard),
      interviewing: tally(history.interviewing),
      offers: tally(history.offers),
      // A job closed as no response is its own outcome and is never counted as answered or rejected.
      waitingNow: tally(sql`${jobs.status} = 'applied' and ${jobs.noResponseAt} is null`),
      noResponseNow: tally(sql`${jobs.status} = 'applied' and ${jobs.noResponseAt} is not null`),
      interviewingNow: now('interviewing'),
      offerNow: now('offer'),
      rejectedNow: now('rejected'),
      withdrawnNow: now('withdrawn'),
      replies: sql<number>`(count(*) filter (where ${wait} >= 0))::int`,
      medianDays: sql<number | null>`percentile_cont(0.5) within group (order by ${wait}) filter (where ${wait} >= 0)`,
      averageDays: sql<number | null>`(avg(${wait}) filter (where ${wait} >= 0))::float8`,
    })
      .from(jobs)
      .leftJoin(history, eq(history.jobId, jobs.id))
      // Every job in the cohort has its source in `named`, which reads the same cohort.
      .innerJoin(named, eq(named.raw, jobs.source))
      .where(cohort)
      // By ordinal: repeating an expression would bind its parameters again and stop grouping.
      .groupBy(sql`grouping sets ((1), (2), ())`),
    db.select({
      status: spans.status,
      days: sql<number>`avg(extract(epoch from ${spans.next} - ${spans.at})) / 86400`,
      spans: sql<number>`count(*)::int`,
    })
      .from(spans)
      .where(sql`${spans.next} is not null and ${spans.undated} = false and ${spans.nextUndated} = false`)
      .groupBy(spans.status),
  ]);

  // Neither key is ever null for a job in the cohort, so a null marks the other grouping set.
  const byWeek = new Map(rows.flatMap((row) => (row.week === null ? [] : [[row.week, row] as const])));
  const totals = rows.find((row) => row.week === null && row.source === null);
  const sources = rows
    .flatMap(({ source, sent, heard, interviewing }) => (source === null ? [] : [{ source, sent, heard, interviewing }]))
    .sort((a, b) => b.sent - a.sent || a.source.localeCompare(b.source));

  const weeks = weekStarts(range).map((week) => {
    const row = byWeek.get(week);
    return { week, count: row?.sent ?? 0, heard: row?.heard ?? 0, interviewing: row?.interviewing ?? 0 };
  });
  const sent = totals?.sent ?? 0;
  const heard = totals?.heard ?? 0;
  const interviewing = totals?.interviewing ?? 0;
  const outcomes = {
    waiting: totals?.waitingNow ?? 0,
    noResponse: totals?.noResponseNow ?? 0,
    interviewing: totals?.interviewingNow ?? 0,
    offer: totals?.offerNow ?? 0,
    rejected: totals?.rejectedNow ?? 0,
    withdrawn: totals?.withdrawnNow ?? 0,
  };
  return {
    weeks,
    sent,
    heard,
    interviewing,
    offers: totals?.offers ?? 0,
    outcomes,
    sources,
    // Pipeline order (saved, applied, interviewing, offer…) rather than alphabetical.
    stages: stageRows
      .map((row) => ({ status: row.status, days: Number(row.days), spans: Number(row.spans) }))
      .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status)),
    firstResponse: {
      count: totals?.replies ?? 0,
      medianDays: totals?.medianDays ?? null,
      averageDays: totals?.averageDays ?? null,
    },
    summary: {
      responseRate: sent ? heard / sent : 0,
      interviewRate: sent ? interviewing / sent : 0,
      active: outcomes.waiting + outcomes.interviewing,
      perWeek: sent / weeks.length,
    },
  };
}

/**
 * The jobs behind one week of the chart. Only the days inside the chosen range count, so a week at
 * either edge shows the same jobs its bar counted.
 */
export async function weekJobs(
  db: Db,
  range: AnalyticsRange,
  week: string,
  zone = timeZone,
): Promise<WeekJob[]> {
  const from = week < range.from ? range.from : week;
  const sunday = isoDay(dayNumber(week) + 6);
  const to = sunday > range.to ? range.to : sunday;
  if (from > to) return [];
  const start = sql`(${from}::date::timestamp at time zone ${zone})`;
  const end = sql`((${to}::date + 1)::timestamp at time zone ${zone})`;
  const rows = await db.select({
    id: jobs.id,
    company: jobs.company,
    title: jobs.title,
    status: jobs.status,
    source: jobs.source,
    appliedAt: jobs.appliedAt,
  })
    .from(jobs)
    .where(and(
      isNull(jobs.deletedAt),
      isNotNull(jobs.appliedAt),
      sql`${jobs.appliedAt} >= ${start}`,
      sql`${jobs.appliedAt} < ${end}`,
    ))
    .orderBy(asc(jobs.appliedAt), asc(jobs.id));
  return rows.map((row) => ({ ...row, appliedAt: row.appliedAt! }));
}

/** A completed stage: entered at `from`, left at `to`. */
export interface StageSpan {
  status: Status;
  from: Date;
  to: Date;
  days: number;
}

/** The spans between consecutive status changes, oldest first. The current stage has no span yet. A span that starts or ends on an undated event is left out. */
export function stageSpans(events: { status: Status; at: Date; id?: string; undated?: boolean }[]): StageSpan[] {
  const ordered = [...events].sort(compareStatusEvents);
  return ordered.slice(0, -1).flatMap((event, index): StageSpan[] => {
    const next = ordered[index + 1]!;
    if (event.undated || next.undated) return [];
    const to = next.at;
    return [{ status: event.status, from: event.at, to, days: (to.getTime() - event.at.getTime()) / DAY }];
  });
}

/** Time in each stage on one job, averaged when a status was entered more than once. */
export function stageDurations(events: { status: Status; at: Date; id?: string; undated?: boolean }[]): StageAverage[] {
  const grouped = new Map<Status, { total: number; spans: number }>();
  for (const span of stageSpans(events)) {
    const seen = grouped.get(span.status) ?? { total: 0, spans: 0 };
    grouped.set(span.status, { total: seen.total + span.days, spans: seen.spans + 1 });
  }
  return [...grouped].map(([status, { total, spans }]) => ({ status, days: total / spans, spans }));
}
