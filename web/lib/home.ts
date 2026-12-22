import { sql } from 'drizzle-orm';
import { STATUSES, isSent } from '@shared/types';
import type { Db } from './db';
import { dayOf, timeZone } from './dates';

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
