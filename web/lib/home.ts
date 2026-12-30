import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { cache } from 'react';
import type { Status } from '@shared/types';
import { STATUSES, isSent } from '@shared/types';
import { dueTodayCount } from './activities';
import type { Db } from './db';
import { appSettings, jobs, statusEvents } from './db/schema';
import { dayOf, dayPlus, daysBefore, timeZone } from './dates';
import { foundApplicationCount, foundApplications, pendingEmailCount } from './emails';
import { hiddenSections, parseHomeLayout, type HomeLayout } from './home-layout';
import { confirmedInvitationOffers } from './invitations';
import { actionableProposalCount, pendingProposals } from './mcp/proposals';
import { pairReceipts } from './mcp/receipts';
import { QUIET_DAYS, UNLIKELY_DAYS } from './stages';
import { templatesOrDefaults, type FollowUpTemplates } from './templates';

/** The owner's order for Home, or the default until they save one. */
export async function homeLayout(db: Db): Promise<HomeLayout> {
  const [row] = await db.select({ layout: appSettings.homeLayout }).from(appSettings).limit(1);
  return parseHomeLayout(row?.layout);
}

/** What Home draws from the settings row, in one read: the layout and the follow-up messages. */
export async function homeSettings(db: Db): Promise<{ layout: HomeLayout; templates: FollowUpTemplates }> {
  const [row] = await db.select({ layout: appSettings.homeLayout, templates: appSettings.followUpTemplates }).from(appSettings).limit(1);
  return { layout: parseHomeLayout(row?.layout), templates: templatesOrDefaults(row?.templates) };
}

/** Request-scoped deduplication so AppLayout and Home share identical reads in one render. */
export const requestHomeSettings = cache((db: Db) => homeSettings(db));
export const requestFoundApplications = cache((db: Db) => foundApplications(db));
export const requestPendingProposals = cache((db: Db) => pendingProposals(db));
export const requestConfirmedOffers = cache((db: Db, day: string) => {
  void day;
  return confirmedInvitationOffers(db);
});

export async function saveHomeLayout(db: Db, input: unknown): Promise<void> {
  const layout = parseHomeLayout(input);
  await db.insert(appSettings).values({ id: 'app', homeLayout: layout })
    .onConflictDoUpdate({ target: appSettings.id, set: { homeLayout: layout } });
}

/** When a job got the answer its status stands for. A move whose date the owner doesn't know has none. */
const answeredAt = sql`max(${statusEvents.at}) filter (where not ${statusEvents.undated})`.mapWith(statusEvents.at);

const answers = (db: Db, ...statuses: Status[]) => db.select({
  id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status, appliedAt: jobs.appliedAt, answeredAt,
}).from(jobs)
  .leftJoin(statusEvents, and(eq(statusEvents.jobId, jobs.id), eq(statusEvents.status, jobs.status)))
  .where(and(inArray(jobs.status, statuses), isNull(jobs.deletedAt)))
  .groupBy(jobs.id);

/** Jobs that got a yes so far, latest answer first. */
export const jobsInConversation = (db: Db) =>
  answers(db, 'interviewing', 'offer').orderBy(sql`${answeredAt} desc nulls last`, jobs.id);

/** How far back Home still calls a rejection news, and how many it shows. */
const RECENT_ANSWER_DAYS = 30;
const RECENT_ANSWERS = 3;

/** The latest rejections with a known date, so Home can show how long each answer took. */
export const recentRejections = (db: Db, now = new Date()) =>
  answers(db, 'rejected').having(gte(answeredAt, daysBefore(now, RECENT_ANSWER_DAYS)))
    .orderBy(desc(answeredAt), jobs.id).limit(RECENT_ANSWERS);

/**
 * Applications worth a follow-up now: past the threshold, not yet so old that Home folds them away, and with nothing
 * else on the page about them, neither a reply waiting nor anything planned.
 */
function quietCount(db: Db, now: Date): Promise<number> {
  const today = dayOf(now);
  return db.$count(jobs, and(
    eq(jobs.status, 'applied'), isNotNull(jobs.appliedAt), isNull(jobs.noResponseAt), isNull(jobs.deletedAt),
    sql`(greatest(${jobs.appliedAt}, (
      select max(done.completed_at) from job_activities done where done.job_id = ${jobs.id} and done.kind = 'follow-up'
    )) at time zone ${timeZone})::date between ${dayPlus(today, -UNLIKELY_DAYS)}::date and ${dayPlus(today, -QUIET_DAYS)}::date`,
    sql`not exists (select 1 from emails waiting where waiting.job_id = ${jobs.id} and waiting.state = 'pending')`,
    sql`not exists (
      select 1 from job_activities planned
      where planned.job_id = ${jobs.id} and planned.completed_at is null
    )`,
  ));
}

/**
 * How many things on Home need the owner now, for the badge on its link: every row there with something to decide or
 * do. Dates still to come, fresh applications and the folded old ones are on the page but don't wait, so they don't count.
 * Nor does a section the owner hid: Home names what waits there instead.
 */
export async function homeWaitingCount(db: Db, now?: Date): Promise<number> {
  const at = now ?? new Date();
  const [{ layout }, replies, found, suggestions, due, waiting, offers] = await Promise.all([
    requestHomeSettings(db),
    pendingEmailCount(db), foundApplicationCount(db), actionableProposalCount(db), dueTodayCount(db, at), quietCount(db, at),
    (now ? confirmedInvitationOffers(db, now) : requestConfirmedOffers(db, dayOf(at))).then((list) => list.length),
  ]);
  const hidden = hiddenSections(layout);
  // An application an agent suggested and its receipt are one row there.
  const paired = found && suggestions && !hidden.has('suggestions') && !hidden.has('found')
    ? pairReceipts(...await Promise.all([requestPendingProposals(db), requestFoundApplications(db)])).size : 0;
  const optional = Object.entries({ found: found - paired, suggestions, waiting } as const);
  return replies + due + offers + optional.reduce((sum, [id, count]) => sum + (hidden.has(id as 'found') ? 0 : count), 0);
}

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
