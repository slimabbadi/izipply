import { and, asc, count, eq, isNull, lte, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ACTIVITY_KINDS, type ActivityKind } from './activity-kind';
import { jobs, jobActivities } from './db/schema';
import type { Db } from './db';
import { calendarDay, dayOf, dayPlus } from './dates';
import { fileTimeNumber } from './file-time';
import { ACTIVITY_LABEL } from './activity-kind';
import { clearNoResponse } from './no-response-db';
import { CLOSED_STATUSES } from './stages';

/** A calendar day, 2026-12-14. Must be a real date: the round trip catches 31 Nov and 30 Feb. */
export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')
  .refine((day) => {
    // Postgres has no year 0000, though it keeps every other four-digit year.
    if (day.startsWith('0000-')) return false;
    const at = calendarDay(day).getTime();
    return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day;
  }, 'Pick a real date.');

/** Wall-clock time as entered, 24 hours: 14:30. */
export const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time, like 14:30.');

export const activityInput = z.object({
  kind: z.enum(ACTIVITY_KINDS),
  day: dayString,
  time: timeString.nullable(),
  notes: z.string().trim().max(2_000),
});
export type ActivityInput = z.infer<typeof activityInput>;

/**
 * One scheduled item as it appears in a JSON export, with the moment it was marked done. The
 * kind and time obey the same rule the add form reads, from the same `checkKindTime`, so a
 * file is refused exactly where manual scheduling would be — and being part of the schema,
 * it refuses the whole file before anything is written.
 */
export const activityFile = activityInput
  .extend({ completedAt: fileTimeNumber.nullish() })
  .superRefine((activity, ctx) => {
    const clash = checkKindTime(activity);
    if (clash) ctx.addIssue({ code: 'custom', message: clash, path: ['time'] });
  });
export type ActivityFile = z.infer<typeof activityFile>;

/** An interview needs a time of day; the other kinds are date-only. The message is for the owner, not the log. */
export function checkKindTime(input: { kind: ActivityKind; time: string | null }): string | null {
  if (input.kind === 'interview' && !input.time) return 'An interview needs a time of day.';
  if (input.kind !== 'interview' && input.time) return `${ACTIVITY_LABEL[input.kind]} is date-only, so leave the time empty.`;
  return null;
}

/** Reads what the owner filled in, or says what to fix, in one message. */
export function readActivity(form: FormData): { data: ActivityInput } | { message: string } {
  const time = String(form.get('time') ?? '');
  const parsed = activityInput.safeParse({
    kind: form.get('kind'),
    day: String(form.get('day') ?? ''),
    time: time || null,
    notes: form.get('notes') ?? '',
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { message: ['day', 'time'].includes(issue.path[0] as string) ? issue.message : 'That couldn’t be scheduled. Check the date.' };
  }
  const clash = checkKindTime(parsed.data);
  return clash ? { message: clash } : { data: parsed.data };
}

const activityId = z.uuid();

/**
 * The job a scheduled item belongs to, when it is still live. A malformed id names no item.
 */
async function liveJob(db: Db, id: string): Promise<string | null> {
  if (!activityId.safeParse(id).success) return null;
  const [row] = await db.select({ jobId: jobActivities.jobId }).from(jobActivities)
    .innerJoin(jobs, eq(jobs.id, jobActivities.jobId))
    .where(and(eq(jobActivities.id, id), isNull(jobs.deletedAt)));
  return row?.jobId ?? null;
}

/** Adds one scheduled item to a live job. Returns its id, or null when the job is gone. */
export async function addActivity(db: Db, jobId: string, input: ActivityInput): Promise<string | null> {
  const [job] = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)));
  if (!job) return null;
  const [added] = await db.insert(jobActivities).values({ jobId, ...input, createdAt: new Date(), updatedAt: new Date() })
    .returning({ id: jobActivities.id });
  // Scheduling an interview means something real happened, so a no-response closure ends.
  if (input.kind === 'interview') await clearNoResponse(db, jobId);
  return added!.id;
}

/** Reschedules, or relabels, one item. Done stays done. */
export async function updateActivity(db: Db, id: string, input: ActivityInput): Promise<boolean> {
  const jobId = await liveJob(db, id);
  if (!jobId) return false;
  const now = new Date();
  await db.update(jobActivities).set({ ...input, updatedAt: now }).where(eq(jobActivities.id, id));
  if (input.kind === 'interview') await clearNoResponse(db, jobId);
  return true;
}

export async function completeActivity(db: Db, id: string): Promise<boolean> {
  if (!(await liveJob(db, id))) return false;
  const now = new Date();
  const done = await db.update(jobActivities).set({ completedAt: now, updatedAt: now })
    .where(and(eq(jobActivities.id, id), isNull(jobActivities.completedAt))).returning({ id: jobActivities.id });
  return !!done.length;
}

export async function reopenActivity(db: Db, id: string): Promise<boolean> {
  if (!(await liveJob(db, id))) return false;
  const now = new Date();
  const reopened = await db.update(jobActivities).set({ completedAt: null, updatedAt: now })
    .where(and(eq(jobActivities.id, id), sql`${jobActivities.completedAt} is not null`)).returning({ id: jobActivities.id });
  return !!reopened.length;
}

/** Deletes one scheduled item on a live job. Returns false when there was no such item. */
export async function deleteActivity(db: Db, id: string): Promise<boolean> {
  if (!(await liveJob(db, id))) return false;
  const deleted = await db.delete(jobActivities).where(eq(jobActivities.id, id)).returning({ id: jobActivities.id });
  return deleted.length > 0;
}

/** The whole schedule of one job, open items first, soonest first. */
export function listJobActivities(db: Db, jobId: string) {
  return db.select({
    id: jobActivities.id, kind: jobActivities.kind, day: jobActivities.day, time: jobActivities.time,
    notes: jobActivities.notes, completedAt: jobActivities.completedAt,
    updatedAt: jobActivities.updatedAt,
  }).from(jobActivities).where(eq(jobActivities.jobId, jobId))
    .orderBy(sql`${jobActivities.completedAt} asc nulls first`, jobActivities.day, sql`${jobActivities.time} asc nulls last`);
}

/** How many days Home looks ahead. */
export const SCHEDULE_AHEAD = 7;

/**
 * The open items that need the owner: every overdue one, then today and the next seven days.
 * One query, joined to the jobs it names, and only live jobs still worth acting on — a deleted
 * job is gone, and a closed one needs nothing. `ahead` null takes every open item, however far off.
 */
export function dueActivities(db: Db, now = new Date(), ahead: number | null = SCHEDULE_AHEAD) {
  return db.select({
    id: jobActivities.id, kind: jobActivities.kind, day: jobActivities.day, time: jobActivities.time,
    notes: jobActivities.notes,
    jobId: jobs.id, company: jobs.company, title: jobs.title,
  }).from(jobActivities)
    .innerJoin(jobs, eq(jobs.id, jobActivities.jobId))
    .where(ahead === null ? stillOpen : dueBy(dayPlus(dayOf(now), ahead)))
    .orderBy(asc(jobActivities.day), sql`${jobActivities.time} asc nulls last`);
}

const stillOpen = and(
  isNull(jobActivities.completedAt),
  isNull(jobs.deletedAt),
  isNull(jobs.noResponseAt),
  notInArray(jobs.status, CLOSED_STATUSES),
);
const dueBy = (day: string) => and(stillOpen, lte(jobActivities.day, day));

/** How many items are overdue or due today, for the count on Home's link. */
export async function dueTodayCount(db: Db, now = new Date()): Promise<number> {
  const [row] = await db.select({ due: count() }).from(jobActivities)
    .innerJoin(jobs, eq(jobs.id, jobActivities.jobId)).where(dueBy(dayOf(now)));
  return row!.due;
}
