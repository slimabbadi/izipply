import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { ATS_HOSTS } from '@shared/job';
import type { Db } from './db';
import { jobs, statusEvents } from './db/schema';
import { calendarDay, dayOf, timeZone } from './dates';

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
    repliedAt: sql<Date>`min(${statusEvents.at}) filter (where ${among('interviewing', 'offer', 'rejected')})`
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

  const rows = await db.select({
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
    .groupBy(sql`grouping sets ((1), (2), ())`);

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
