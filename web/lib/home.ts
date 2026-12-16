import { sql } from 'drizzle-orm';
import { ACTIVITY_LABEL } from './activity-kind';
import { READS_AS } from './email-kinds';
import type { ActivityKind } from './activity-kind';
import type { Status } from '@shared/types';
import { STATUS_LABEL, STATUSES, isSent } from '@shared/types';
import type { Db } from './db';
import { appSettings, LINKED_EMAIL_STATES } from './db/schema';
import { dayOf, dayPlus, timeZone } from './dates';
import { statusEventRank } from './status-event-order';
import { defaultHomeLayout, parseHomeLayout } from './home-layout';
import type { HomeEvent, HomeEventKind, HomeLayout, HomeLayoutSaveResult, HomeRange } from './home-layout';

/** The owner's Home layout, merged with the widgets this release knows so new ones appear at the end. */
export async function homeLayout(db: Db): Promise<HomeLayout> {
  const [row] = await db.select({ layout: appSettings.homeLayout }).from(appSettings).limit(1);
  return parseHomeLayout(row?.layout);
}

const SAVE_FAILED = 'That layout couldn’t be saved. Reload the page and try again.';

/** Saves the posted layout after checking its shape and merging unknown or missing widgets. */
export async function saveHomeLayout(db: Db, input: unknown): Promise<HomeLayoutSaveResult> {
  if (!input || typeof input !== 'object' || !Array.isArray((input as { widgets?: unknown }).widgets)) {
    return { ok: false, message: SAVE_FAILED };
  }
  const layout = parseHomeLayout(input);
  await db.insert(appSettings)
    .values({ id: 'app', homeLayout: layout })
    .onConflictDoUpdate({ target: appSettings.id, set: { homeLayout: layout } });
  return { ok: true, layout };
}

/** Clears the saved layout, so every default comes back. */
export async function resetHomeLayout(db: Db): Promise<HomeLayoutSaveResult> {
  await db.insert(appSettings)
    .values({ id: 'app', homeLayout: null })
    .onConflictDoUpdate({ target: appSettings.id, set: { homeLayout: null } });
  return { ok: true, layout: defaultHomeLayout() };
}

/** A reply's status, matching how an accepted mail kind moves a job. */
const REPLY_STATUS: Record<string, Status | undefined> = {
  received: 'applied',
  interview: 'interviewing',
  offer: 'offer',
  rejected: 'rejected',
};

function dayOfIn(at: Date, zone: string): string {
  return zone === timeZone
    ? dayOf(at)
    : new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export interface Streak {
  /** Consecutive local calendar days with an application sent, ending today or yesterday. */
  days: number;
  /** False when today has none yet, so the streak still counts up to yesterday. */
  extendedToday: boolean;
}

/**
 * Applications sent on consecutive local calendar days, ending today or, when today has none yet,
 * yesterday. One query; deleted jobs, unsent statuses and jobs without a date sent stay out, and
 * the owner's time zone decides each day across daylight-saving changes.
 */
export async function applicationStreak(db: Db, now = new Date(), zone = timeZone): Promise<Streak> {
  const today = dayOfIn(now, zone);
  const sent = STATUSES.filter(isSent);
  const statuses = sql.join(sent.map((status) => sql`${status}`), sql`, `);
  const result = await db.execute(sql`
    with recursive days as (
      select distinct (j.applied_at at time zone ${zone})::date as day
      from jobs j
      where j.deleted_at is null
        and j.applied_at is not null
        and j.status in (${statuses})
    ),
    anchor as (
      select max(day) as day from days
      where day in (${today}::date, ${today}::date - 1)
    ),
    walk as (
      select day from anchor where day is not null
      union all
      select (w.day - 1)::date from walk w
      join days d on d.day = w.day - 1
    )
    select count(*)::int as days,
      exists(select 1 from days where day = ${today}::date) as extended_today
    from walk
  `) as unknown as { rows?: { days: number | string; extended_today: boolean }[] };
  const row = result.rows?.[0];
  return { days: Number(row?.days ?? 0), extendedToday: row?.extended_today ?? false };
}

interface EventRow {
  kind: HomeEventKind;
  event_id: string;
  at: Date | string;
  job_id: string | null;
  company: string | null;
  title: string | null;
  value: string | null;
  extra: string | null;
}

/**
 * What happened in the last 1, 3 or 7 calendar days in the owner's time zone: status changes, jobs
 * added, replies filed under a live job, activities scheduled or completed, and own effort records.
 * One query over the existing tables; deleted jobs and deleted efforts stay out, and only the
 * columns each line draws are read.
 */
export async function recentEvents(
  db: Db,
  range: HomeRange,
  now = new Date(),
  zone = timeZone,
): Promise<HomeEvent[]> {
  const today = dayOfIn(now, zone);
  const startDay = dayPlus(today, -(range - 1));
  const endDay = dayPlus(today, 1);
  const start = sql`(${startDay}::date::timestamp at time zone ${zone})`;
  const end = sql`(${endDay}::date::timestamp at time zone ${zone})`;
  const linkedStates = sql.join(LINKED_EMAIL_STATES.map((state) => sql`${state}`), sql`, `);
  const result = await db.execute(sql`
    select 'status' as kind, se.id::text as event_id, se.at as at,
      j.id as job_id, j.company as company, j.title as title,
      se.status as value, null::text as extra,
      ${statusEventRank(sql.raw('se.status'))} as status_rank
    from status_events se
    inner join jobs j on j.id = se.job_id
    where j.deleted_at is null and se.at >= ${start} and se.at < ${end}
    union all
    select 'job', j.id, j.created_at, j.id, j.company, j.title, null::text, null::text, null::int
    from jobs j
    where j.deleted_at is null and j.created_at >= ${start} and j.created_at < ${end}
    union all
    select 'reply', e.id, e.filed_at, j.id, j.company, j.title, e.kind, e.state, null::int
    from emails e
    inner join jobs j on j.id = e.job_id
    where j.deleted_at is null and e.state in (${linkedStates})
      and e.filed_at >= ${start} and e.filed_at < ${end}
    union all
    select 'activity-scheduled', a.id::text, a.created_at, j.id, j.company, j.title, a.kind, null::text, null::int
    from job_activities a
    inner join jobs j on j.id = a.job_id
    where j.deleted_at is null and a.created_at >= ${start} and a.created_at < ${end}
    union all
    select 'activity-completed', a.id::text, a.completed_at, j.id, j.company, j.title, a.kind, null::text, null::int
    from job_activities a
    inner join jobs j on j.id = a.job_id
    where j.deleted_at is null and a.completed_at >= ${start} and a.completed_at < ${end}
    union all
    select 'effort', ee.id::text, ee.created_at, null::text, null::text, null::text, ee.employer, ee.position, null::int
    from effort_entries ee
    where ee.deleted_at is null and ee.created_at >= ${start} and ee.created_at < ${end}
    order by at desc, kind, status_rank desc nulls last, event_id
  `) as unknown as { rows?: EventRow[] };
  const rows = result.rows ?? [];
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' });
  return rows.map((row) => {
    const at = new Date(row.at);
    const jobName = [row.company, row.title].filter(Boolean).join(' · ') || 'Untitled job';
    const jobId = row.job_id;
    let label: string;
    let detail: string;
    let href: string;
    let status: Status | undefined;
    switch (row.kind) {
      case 'status': {
        const value = row.value as Status;
        const known = Boolean(STATUS_LABEL[value]);
        label = `Moved to ${known ? STATUS_LABEL[value] : row.value ?? 'another status'}`;
        status = known ? value : undefined;
        detail = jobName;
        href = `/jobs/${jobId}`;
        break;
      }
      case 'job':
        label = 'Job added';
        detail = jobName;
        href = `/jobs/${jobId}`;
        break;
      case 'reply':
        label = `Reply filed: ${READS_AS[row.value as keyof typeof READS_AS] ?? 'email'}`;
        status = row.value ? REPLY_STATUS[row.value] : undefined;
        detail = jobName;
        href = `/jobs/${jobId}`;
        break;
      case 'activity-scheduled':
        label = `Scheduled ${ACTIVITY_LABEL[row.value as ActivityKind] ?? 'item'}`;
        detail = jobName;
        href = `/jobs/${jobId}`;
        break;
      case 'activity-completed':
        label = `Completed ${ACTIVITY_LABEL[row.value as ActivityKind] ?? 'item'}`;
        detail = jobName;
        href = `/jobs/${jobId}`;
        break;
      case 'effort':
        label = 'Effort added';
        detail = [row.value, row.extra].filter(Boolean).join(' · ') || 'Own record';
        href = `/analytics/efforts?month=${dayOfIn(at, zone).slice(0, 7)}`;
        break;
    }
    return {
      key: `${row.kind}:${row.event_id}`,
      kind: row.kind,
      at: at.getTime(),
      time: clock.format(at),
      day: dayOfIn(at, zone),
      label,
      ...(status ? { status } : {}),
      detail,
      href,
    };
  });
}
