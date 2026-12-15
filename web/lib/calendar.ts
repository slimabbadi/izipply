import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { AnyColumn } from 'drizzle-orm';
import { z } from 'zod';
import { STATUS_LABEL } from '@shared/types';
import type { Status } from '@shared/types';
import { ACTIVITY_LABEL } from './activity-kind';
import { dayString, timeString } from './activities';
import { CALENDAR_MAX_DATE, CALENDAR_MIN_DATE } from './calendar-view';
import type { CalendarItem, CalendarJob, CalendarRange } from './calendar-view';
import type { Db } from './db';
import { calendarEntries, emails, interviewInvitations, jobActivities, jobs, statusEvents } from './db/schema';
import { dayOf, timeZone } from './dates';
import { buildInvitationView, type InvitationActivity } from './invitation-view';
import { UNPRINTABLE } from './unprintable';

/** What the calendar shows from the board's own history, plus the owner's scheduled and own entries. */
const STATUS_EVENT_KINDS: Status[] = ['interviewing', 'offer', 'rejected', 'withdrawn'];

const jobName = (company: string, title: string) => [company, title].filter(Boolean).join(' · ') || 'Untitled job';

/**
 * Every calendar item whose day falls inside the visible range. Derived entries use the owner's
 * calendar day (`dayOf`) and the range bounds are the owner's local midnights, so an application
 * late in the evening lands on the right day and the edges are inclusive. Five narrow, bounded
 * queries — applied dates, status changes, interview emails, scheduled items and own entries —
 * joined only to live jobs. Deleted, trashed and erased jobs contribute nothing.
 */
export async function calendarItems(db: Db, range: CalendarRange, now = new Date()): Promise<CalendarItem[]> {
  const zone = timeZone;
  const start = sql`(${range.from}::date::timestamp at time zone ${zone})`;
  const end = sql`((${range.to}::date + 1)::timestamp at time zone ${zone})`;
  const inInstantRange = (column: AnyColumn) => and(
    sql`${column} >= ${start}`,
    sql`${column} < ${end}`,
  );

  const [applied, statuses, mail, activities, entries, invitations] = await Promise.all([
    db.select({
      id: jobs.id, company: jobs.company, title: jobs.title, at: jobs.appliedAt,
    }).from(jobs)
      .where(and(isNull(jobs.deletedAt), isNotNull(jobs.appliedAt), inInstantRange(jobs.appliedAt))),
    db.select({
      id: statusEvents.id, status: statusEvents.status, at: statusEvents.at,
      jobId: jobs.id, company: jobs.company, title: jobs.title,
    }).from(statusEvents)
      .innerJoin(jobs, eq(jobs.id, statusEvents.jobId))
      .where(and(
        isNull(jobs.deletedAt),
        sql`${statusEvents.status} in (${sql.join(STATUS_EVENT_KINDS.map((status) => sql`${status}`), sql`, `)})`,
        inInstantRange(statusEvents.at),
      )),
    db.select({
      id: emails.id, at: emails.receivedAt,
      jobId: jobs.id, company: jobs.company, title: jobs.title,
    }).from(emails)
      .innerJoin(jobs, eq(jobs.id, emails.jobId))
      .where(and(
        isNull(jobs.deletedAt),
        eq(emails.kind, 'interview'),
        ne(emails.state, 'ignored'),
        inInstantRange(emails.receivedAt),
      )),
    db.select({
      id: jobActivities.id, kind: jobActivities.kind, day: jobActivities.day, time: jobActivities.time,
      notes: jobActivities.notes, completedAt: jobActivities.completedAt,
      jobId: jobs.id, company: jobs.company, title: jobs.title,
    }).from(jobActivities)
      .innerJoin(jobs, eq(jobs.id, jobActivities.jobId))
      .where(and(
        isNull(jobs.deletedAt),
        gte(jobActivities.day, range.from),
        lte(jobActivities.day, range.to),
      )),
    db.select({
      id: calendarEntries.id, title: calendarEntries.title, day: calendarEntries.day,
      time: calendarEntries.time, notes: calendarEntries.notes,
    }).from(calendarEntries)
      .where(and(gte(calendarEntries.day, range.from), lte(calendarEntries.day, range.to))),
    db.select({
      uid: interviewInvitations.uid, messageId: interviewInvitations.messageId,
      sequence: interviewInvitations.sequence, method: interviewInvitations.method,
      startsAt: interviewInvitations.startsAt, inviteTitle: interviewInvitations.title,
      organizer: interviewInvitations.organizer, state: interviewInvitations.state,
      activityId: interviewInvitations.activityId, appliedStart: interviewInvitations.appliedStart,
      linkedId: jobActivities.id, linkedDay: jobActivities.day, linkedTime: jobActivities.time,
      linkedJobId: jobActivities.jobId,
      jobId: jobs.id, company: jobs.company, title: jobs.title,
    }).from(interviewInvitations)
      .innerJoin(emails, eq(emails.id, interviewInvitations.messageId))
      .innerJoin(jobs, eq(jobs.id, emails.jobId))
      .leftJoin(jobActivities, and(
        eq(jobActivities.id, interviewInvitations.activityId),
        eq(jobActivities.jobId, emails.jobId),
      ))
      .where(and(
        isNull(jobs.deletedAt),
        isNull(jobs.purgedAt),
        inArray(emails.state, ['pending', 'accepted']),
        eq(interviewInvitations.state, 'offered'),
        eq(interviewInvitations.method, 'REQUEST'),
        isNotNull(interviewInvitations.startsAt),
        inInstantRange(interviewInvitations.startsAt),
      )),
  ]);

  const items: CalendarItem[] = [
    ...applied.flatMap((row): CalendarItem[] => row.at ? [{
      key: `applied:${row.id}`, type: 'applied', day: dayOf(row.at), time: null,
      title: STATUS_LABEL.applied, jobId: row.id, jobName: jobName(row.company, row.title),
      jobCompany: row.company || undefined, jobRole: row.title || undefined,
      status: 'applied', source: 'derived',
    }] : []),
    ...statuses.map((row): CalendarItem => ({
      key: `status:${row.id}`, type: 'status', day: dayOf(row.at), time: null,
      title: STATUS_LABEL[row.status], jobId: row.jobId, jobName: jobName(row.company, row.title),
      jobCompany: row.company || undefined, jobRole: row.title || undefined,
      status: row.status, source: 'derived',
    })),
    ...mail.map((row): CalendarItem => ({
      key: `email:${row.id}`, type: 'email', day: dayOf(row.at), time: null,
      title: 'Interview email', jobId: row.jobId, jobName: jobName(row.company, row.title),
      jobCompany: row.company || undefined, jobRole: row.title || undefined,
      source: 'derived',
    })),
    ...activities.map((row): CalendarItem => ({
      key: `activity:${row.id}`, type: row.kind, day: row.day, time: row.time,
      title: ACTIVITY_LABEL[row.kind], jobId: row.jobId, jobName: jobName(row.company, row.title),
      jobCompany: row.company || undefined, jobRole: row.title || undefined,
      notes: row.notes, done: !!row.completedAt, activityId: row.id, source: 'activity',
    })),
    ...entries.map((row): CalendarItem => ({
      key: `entry:${row.id}`, type: 'mine', day: row.day, time: row.time,
      title: row.title, notes: row.notes, entryId: row.id, source: 'entry',
    })),
    ...invitations.flatMap((row): CalendarItem[] => {
      const activity: InvitationActivity | null = row.linkedId && row.linkedDay && row.linkedTime && row.linkedJobId
        ? { id: row.linkedId, day: row.linkedDay, time: row.linkedTime, jobId: row.linkedJobId }
        : null;
      const view = buildInvitationView({
        uid: row.uid, messageId: row.messageId, sequence: row.sequence, method: row.method,
        startsAt: row.startsAt, title: row.inviteTitle, organizer: row.organizer,
        state: row.state, activityId: row.activityId, appliedStart: row.appliedStart,
      }, activity, now, zone);
      if (!view || (view.kind !== 'add' && view.kind !== 'update')) return [];
      return [{
        key: `invitation:${row.uid}`, type: 'interview', day: view.day, time: view.time,
        title: view.title || 'Interview invitation', jobId: row.jobId, jobName: jobName(row.company, row.title),
        jobCompany: row.company || undefined, jobRole: row.title || undefined,
        suggested: true, invitation: view, source: 'invitation',
      }];
    }),
  ];
  return items.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.title.localeCompare(b.title) || a.key.localeCompare(b.key)));
}

/** Every live job, for the job picker in the entry dialog. Only the fields its label needs. */
export async function listCalendarJobs(db: Db): Promise<CalendarJob[]> {
  const rows = await db.select({ id: jobs.id, company: jobs.company, title: jobs.title })
    .from(jobs)
    .where(isNull(jobs.deletedAt))
    .orderBy(asc(jobs.company), asc(jobs.title), asc(jobs.id));
  return rows.map((row) => ({ id: row.id, label: jobName(row.company, row.title) }));
}

export const CALENDAR_TITLE_MAX = 200;
export const CALENDAR_NOTES_MAX = 2_000;

/** Own entries stay inside the range Postgres and JavaScript format reliably as a four-digit year. */
const calendarEntryDay = dayString.refine(
  (day) => day >= CALENDAR_MIN_DATE && day <= CALENDAR_MAX_DATE,
  `Pick a date between ${CALENDAR_MIN_DATE.slice(0, 4)} and ${CALENDAR_MAX_DATE.slice(0, 4)}.`,
);

/** The fields of one of the owner's own calendar entries, shared by the form and the import. */
const calendarEntryFields = {
  title: z.string().trim()
    .min(1, 'Add a title.')
    .max(CALENDAR_TITLE_MAX, `Keep the title to ${CALENDAR_TITLE_MAX} characters or fewer.`)
    .refine((text) => !UNPRINTABLE.test(text), 'Remove the invisible characters.'),
  day: calendarEntryDay,
  time: timeString.nullable().default(null),
  notes: z.string().trim()
    .max(CALENDAR_NOTES_MAX, `Keep the notes to ${CALENDAR_NOTES_MAX} characters or fewer.`)
    .refine((text) => !UNPRINTABLE.test(text), 'Remove the invisible characters.')
    .default(''),
};

export const calendarEntryInput = z.object(calendarEntryFields);
export type CalendarEntryInput = z.infer<typeof calendarEntryInput>;

/** Reads one own entry from the calendar dialog, or says what to fix. */
export function readCalendarEntry(form: FormData): { data: CalendarEntryInput } | { message: string } {
  const time = String(form.get('time') ?? '');
  const parsed = calendarEntryInput.safeParse({
    title: form.get('title') ?? '',
    day: String(form.get('day') ?? ''),
    time: time || null,
    notes: form.get('notes') ?? '',
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue.path[0];
    const message = ['day', 'time', 'title', 'notes'].includes(path as string)
      ? issue.message
      : 'That entry couldn’t be saved. Check the date and title.';
    return { message };
  }
  return { data: parsed.data };
}

/** Adds one own entry. */
export async function addCalendarEntry(db: Db, input: CalendarEntryInput): Promise<boolean> {
  const now = new Date();
  await db.insert(calendarEntries).values({ ...input, createdAt: now, updatedAt: now });
  return true;
}

/** Edits one own entry. False when the id is unknown. */
export async function updateCalendarEntry(db: Db, id: string, input: CalendarEntryInput): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false;
  const updated = await db.update(calendarEntries)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(calendarEntries.id, id))
    .returning({ id: calendarEntries.id });
  return updated.length > 0;
}

/** Deletes one own entry. False when the id is unknown. */
export async function deleteCalendarEntry(db: Db, id: string): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false;
  const deleted = await db.delete(calendarEntries)
    .where(eq(calendarEntries.id, id))
    .returning({ id: calendarEntries.id });
  return deleted.length > 0;
}

/** The largest timestamp a JavaScript Date can hold, which is also inside Postgres's range. */
const MAX_FILE_TIME = 8_640_000_000_000_000;
const fileTime = z.number()
  .refine((ms) => Number.isFinite(ms) && ms >= 0 && ms <= MAX_FILE_TIME, 'Use a valid timestamp.')
  .transform((ms) => new Date(ms));

/** One own entry in a JSON export. Reuses the form's own rules for title, day, time and notes. */
export const calendarEntryFile = z.object({
  id: z.uuid(),
  ...calendarEntryFields,
  createdAt: fileTime,
  updatedAt: fileTime,
});

/** The top-level `calendarEntries` array in an export. Missing from files from before version 4. */
export const calendarEntriesFile = z.array(calendarEntryFile);
export type CalendarEntryFile = z.infer<typeof calendarEntryFile>;

export interface ExportedCalendarEntry {
  id: string;
  title: string;
  day: string;
  time: string | null;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

/** Every own entry, in the same shape the import takes back. */
export async function exportCalendarEntries(db: Db): Promise<ExportedCalendarEntry[]> {
  const rows = await db.select({
    id: calendarEntries.id, title: calendarEntries.title, day: calendarEntries.day,
    time: calendarEntries.time, notes: calendarEntries.notes,
    createdAt: calendarEntries.createdAt, updatedAt: calendarEntries.updatedAt,
  }).from(calendarEntries)
    .orderBy(asc(calendarEntries.day), asc(calendarEntries.time), asc(calendarEntries.createdAt), asc(calendarEntries.id));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  }));
}

/** One insert stays well under Postgres's 65,535 bind-parameter limit. */
const ENTRY_IMPORT_BATCH = 1_000;

/**
 * Puts parsed own entries from a backup back on the calendar. Ids are kept, so importing the same
 * file again adds nothing and never overwrites changes made since.
 */
export async function importCalendarEntriesParsed(
  db: Db,
  parsed: readonly CalendarEntryFile[],
): Promise<{ added: number; skipped: number }> {
  const unique = [...new Map(parsed.map((entry) => [entry.id, entry])).values()];
  if (!unique.length) return { added: 0, skipped: 0 };
  let added = 0;
  for (let start = 0; start < unique.length; start += ENTRY_IMPORT_BATCH) {
    const batch = unique.slice(start, start + ENTRY_IMPORT_BATCH);
    const inserted = await db.insert(calendarEntries)
      .values(batch.map(({ id, title, day, time, notes, createdAt, updatedAt }) => ({
        id, title, day, time, notes, createdAt, updatedAt,
      })))
      .onConflictDoNothing({ target: calendarEntries.id })
      .returning({ id: calendarEntries.id });
    added += inserted.length;
  }
  return { added, skipped: parsed.length - added };
}

/**
 * Puts own entries from a backup back on the calendar. Validates the whole list first, before
 * anything is written.
 */
export async function importCalendarEntries(db: Db, input: unknown): Promise<{ added: number; skipped: number }> {
  return importCalendarEntriesParsed(db, calendarEntriesFile.parse(input));
}
