import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { Db } from './db';
import { calendarEntries, calendarFeeds, jobActivities, jobs } from './db/schema';
import { ACTIVITY_LABEL } from './activity-kind';
import { dayOf, dayPlus, timeZone } from './dates';
import { buildCalendarIcs, eventSequence, type IcsEvent } from './ics';
import { zonedMoment } from './zone';

/** A 256-bit token in base64url: 43 characters, the same shape as a device token. */
export const CALENDAR_FEED_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const FEED_PAST_DAYS = 90;
export const FEED_FUTURE_DAYS = 365;
export const FEED_MAX_EVENTS = 500;
/** A timed entry lasts an hour in the calendar; the schedule stores only its start. */
const FEED_EVENT_MINUTES = 60;
/** Writes to `lastFetchedAt` are at most this far apart. */
export const FEED_TOUCH_MS = 60 * 60_000;

/** Only the hash is kept: a database copy or an export can't be turned back into a working link. */
export const hashCalendarFeedToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Makes a new link, replacing any earlier one in the same transaction so the old token stops working at once.
 * Returns the raw token once; the caller shows it and does not store it.
 */
export async function createCalendarFeed(db: Db, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const hash = hashCalendarFeedToken(token);
  await db.transaction(async (tx) => {
    await tx.delete(calendarFeeds);
    await tx.insert(calendarFeeds).values({ id: randomUUID(), hash, createdAt: now });
  });
  return token;
}

/** Turns the subscription off: the link stops working and the row is gone. */
export async function removeCalendarFeed(db: Db): Promise<void> {
  await db.delete(calendarFeeds);
}

/** The current link's dates, never its token or hash. Null when the owner turned it off. */
export async function readCalendarFeed(db: Db): Promise<{ createdAt: Date; lastFetchedAt: Date | null } | null> {
  const [row] = await db.select({ createdAt: calendarFeeds.createdAt, lastFetchedAt: calendarFeeds.lastFetchedAt })
    .from(calendarFeeds).orderBy(desc(calendarFeeds.createdAt)).limit(1);
  return row ?? null;
}

/** The stored hash and fetch time for a live token, or undefined for a malformed, replaced or turned-off one. */
export async function findCalendarFeed(db: Db, token: string): Promise<{ hash: string; lastFetchedAt: Date | null } | undefined> {
  if (!CALENDAR_FEED_TOKEN.test(token)) return undefined;
  const [row] = await db.select({ hash: calendarFeeds.hash, lastFetchedAt: calendarFeeds.lastFetchedAt })
    .from(calendarFeeds).where(eq(calendarFeeds.hash, hashCalendarFeedToken(token))).limit(1);
  return row;
}

/** Records a fetch, at most once an hour, so repeated polling doesn't write each time. */
export async function touchCalendarFeed(db: Db, hash: string, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - FEED_TOUCH_MS);
  await db.update(calendarFeeds).set({ lastFetchedAt: now }).where(and(
    eq(calendarFeeds.hash, hash),
    or(isNull(calendarFeeds.lastFetchedAt), lte(calendarFeeds.lastFetchedAt, cutoff)),
  ));
}

/** The configured public address of this server, never a request's Host header. */
export function calendarFeedBaseUrl(): string | undefined {
  const configured = process.env.BETTER_AUTH_URL?.trim();
  const origin = configured ? URL.parse(configured) : undefined;
  return origin?.origin;
}

/**
 * The absolute link, built from the configured public address. Undefined without one, so Settings
 * can say what to set instead of showing a guessed host.
 */
export function calendarFeedUrl(token: string): string | undefined {
  const origin = calendarFeedBaseUrl();
  return origin ? `${origin}/api/calendar/${token}.ics` : undefined;
}

function feedEvent(entry: {
  uid: string;
  title: string;
  day: string;
  time: string | null;
  updatedAt: Date;
  key: string;
}): { event: IcsEvent; day: string; time: string; key: string } | undefined {
  let timing: IcsEvent['timing'];
  if (entry.time === null) {
    timing = { kind: 'all-day', day: entry.day };
  } else {
    const start = zonedMoment(entry.day, entry.time, timeZone);
    if (!start) return undefined;
    timing = { kind: 'timed', start, end: new Date(start.getTime() + FEED_EVENT_MINUTES * 60_000) };
  }
  return {
    event: {
      uid: entry.uid,
      title: entry.title,
      timing,
      // Stamped from the row, not the request clock, so unchanged polls produce the same bytes and ETag.
      stamp: entry.updatedAt,
      sequence: eventSequence(entry.updatedAt.getTime()),
      lastModified: entry.updatedAt,
      status: 'CONFIRMED',
    },
    day: entry.day,
    time: entry.time ?? '',
    key: entry.key,
  };
}

/**
 * The feed's VEVENTs: open scheduled items of live jobs and the owner's own entries, from 90 days back
 * to 365 days ahead, oldest first and capped. Notes, mail, posting text, contacts and links are never
 * selected or written. Finished items and removed items simply stay out of the feed.
 */
export async function calendarFeedEvents(db: Db, now = new Date()): Promise<IcsEvent[]> {
  const today = dayOf(now);
  const from = dayPlus(today, -FEED_PAST_DAYS);
  const to = dayPlus(today, FEED_FUTURE_DAYS);
  const [activities, entries] = await Promise.all([
    db.select({
      id: jobActivities.id,
      kind: jobActivities.kind,
      day: jobActivities.day,
      time: jobActivities.time,
      updatedAt: jobActivities.updatedAt,
      company: jobs.company,
      role: jobs.title,
    }).from(jobActivities)
      .innerJoin(jobs, eq(jobs.id, jobActivities.jobId))
      .where(and(
        isNull(jobs.deletedAt),
        isNull(jobActivities.completedAt),
        gte(jobActivities.day, from),
        lte(jobActivities.day, to),
      )),
    db.select({
      id: calendarEntries.id,
      title: calendarEntries.title,
      day: calendarEntries.day,
      time: calendarEntries.time,
      updatedAt: calendarEntries.updatedAt,
    }).from(calendarEntries)
      .where(and(gte(calendarEntries.day, from), lte(calendarEntries.day, to))),
  ]);

  const events = [
    ...activities.flatMap((row) => {
      const title = [ACTIVITY_LABEL[row.kind], row.company.trim(), row.role.trim()].filter(Boolean).join(' · ');
      const made = feedEvent({
        uid: `jobfill-activity-${row.id}`,
        title,
        day: row.day,
        time: row.time,
        updatedAt: row.updatedAt,
        key: `activity:${row.id}`,
      });
      return made ? [made] : [];
    }),
    ...entries.flatMap((row) => {
      const made = feedEvent({
        uid: `jobfill-entry-${row.id}`,
        title: row.title,
        day: row.day,
        time: row.time,
        updatedAt: row.updatedAt,
        key: `entry:${row.id}`,
      });
      return made ? [made] : [];
    }),
  ];

  return events
    .sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.key.localeCompare(b.key))
    .slice(0, FEED_MAX_EVENTS)
    .map((item) => item.event);
}

/** The whole `.ics` document for the subscription link. */
export async function calendarFeedIcs(db: Db, now = new Date()): Promise<string> {
  return buildCalendarIcs(await calendarFeedEvents(db, now));
}

/**
 * Looks up a token, builds its feed and records the fetch at most hourly unless `recordFetch` is false.
 * Undefined for any refused token.
 */
export async function loadCalendarFeed(
  db: Db,
  token: string,
  now = new Date(),
  recordFetch = true,
): Promise<string | undefined> {
  const feed = await findCalendarFeed(db, token);
  if (!feed) return undefined;
  const ics = await calendarFeedIcs(db, now);
  if (recordFetch && (!feed.lastFetchedAt || now.getTime() - feed.lastFetchedAt.getTime() >= FEED_TOUCH_MS)) {
    await touchCalendarFeed(db, feed.hash, now);
  }
  return ics;
}
