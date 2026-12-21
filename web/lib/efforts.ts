import { and, asc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Status } from '@shared/types';
import { dayString } from './activities';
import { CALENDAR_MAX_DATE, CALENDAR_MIN_DATE } from './calendar-view';
import { fileTime } from './file-time';
import type { Db } from './db';
import { effortEntries, jobs } from './db/schema';
import { dayOf, timeZone } from './dates';
import { EFFORT_KINDS, type EffortKind } from './effort-kind';
import {
  EFFORT_LANGUAGES, effortsCsv, formatEffortRows, type EffortRange, type EffortSourceRow,
} from './efforts-report';
import { UNPRINTABLE } from './unprintable';

export const EFFORT_EMPLOYER_MAX = 200;
export const EFFORT_POSITION_MAX = 200;
export const EFFORT_RESULT_MAX = 200;

/** Own entries stay inside the range Postgres and JavaScript format reliably as a four-digit year. */
const effortDay = dayString.refine(
  (day) => day >= CALENDAR_MIN_DATE && day <= CALENDAR_MAX_DATE,
  `Pick a date between ${CALENDAR_MIN_DATE.slice(0, 4)} and ${CALENDAR_MAX_DATE.slice(0, 4)}.`,
);

/** The fields of one of the owner's own effort records, shared by the form and the import. */
const effortEntryFields = {
  day: effortDay,
  employer: z.string().trim()
    .min(1, 'Add an employer.')
    .max(EFFORT_EMPLOYER_MAX, `Keep the employer to ${EFFORT_EMPLOYER_MAX} characters or fewer.`)
    .refine((text) => !UNPRINTABLE.test(text), 'Remove the invisible characters.'),
  position: z.string().trim()
    .max(EFFORT_POSITION_MAX, `Keep the position to ${EFFORT_POSITION_MAX} characters or fewer.`)
    .refine((text) => !UNPRINTABLE.test(text), 'Remove the invisible characters.')
    .default(''),
  kind: z.enum(EFFORT_KINDS),
  result: z.string().trim()
    .max(EFFORT_RESULT_MAX, `Keep the result to ${EFFORT_RESULT_MAX} characters or fewer.`)
    .refine((text) => !UNPRINTABLE.test(text), 'Remove the invisible characters.')
    .default(''),
};

export const effortEntryInput = z.object(effortEntryFields);
export type EffortEntryInput = z.infer<typeof effortEntryInput>;

/** Reads one own record from the effort dialog, or says what to fix. */
export function readEffortEntry(form: FormData): { data: EffortEntryInput } | { message: string } {
  const parsed = effortEntryInput.safeParse({
    day: String(form.get('day') ?? ''),
    employer: form.get('employer') ?? '',
    position: form.get('position') ?? '',
    kind: form.get('kind'),
    result: form.get('result') ?? '',
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue.path[0];
    if (path === 'kind') return { message: 'Choose a kind.' };
    const message = ['day', 'employer', 'position', 'result'].includes(path as string)
      ? issue.message
      : 'That entry couldn’t be saved. Check the date and employer.';
    return { message };
  }
  return { data: parsed.data };
}

/** Adds one own effort record. */
export async function addEffortEntry(db: Db, input: EffortEntryInput): Promise<boolean> {
  const now = new Date();
  await db.insert(effortEntries).values({ ...input, createdAt: now, updatedAt: now });
  return true;
}

/** Edits one own effort record. False when the id is unknown or the entry was deleted. */
export async function updateEffortEntry(db: Db, id: string, input: EffortEntryInput): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false;
  const updated = await db.update(effortEntries)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(effortEntries.id, id), isNull(effortEntries.deletedAt)))
    .returning({ id: effortEntries.id });
  return updated.length > 0;
}

/** Soft-deletes one own effort record. The row stays as a marker so an import cannot revive it. */
export async function deleteEffortEntry(db: Db, id: string): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false;
  const now = new Date();
  const deleted = await db.update(effortEntries)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(effortEntries.id, id), isNull(effortEntries.deletedAt)))
    .returning({ id: effortEntries.id });
  return deleted.length > 0;
}

/**
 * Every row for the report in a range: live jobs with an applied date inside the owner's calendar
 * days, read through the same time-zone bounds as Analytics, plus the owner's own live entries.
 * Saved jobs have no applied date and stay out; deleted jobs and deleted entries stay out.
 */
export async function effortRows(db: Db, range: EffortRange): Promise<EffortSourceRow[]> {
  const zone = timeZone;
  const start = sql`(${range.from}::date::timestamp at time zone ${zone})`;
  const end = sql`((${range.to}::date + 1)::timestamp at time zone ${zone})`;
  const [jobRows, entryRows] = await Promise.all([
    db.select({
      id: jobs.id, company: jobs.company, title: jobs.title, location: jobs.location,
      source: jobs.source, status: jobs.status, appliedAt: jobs.appliedAt,
    }).from(jobs)
      .where(and(
        isNull(jobs.deletedAt),
        isNotNull(jobs.appliedAt),
        sql`${jobs.appliedAt} >= ${start}`,
        sql`${jobs.appliedAt} < ${end}`,
      )),
    db.select({
      id: effortEntries.id, day: effortEntries.day, employer: effortEntries.employer,
      position: effortEntries.position, kind: effortEntries.kind, result: effortEntries.result,
    }).from(effortEntries)
      .where(and(
        isNull(effortEntries.deletedAt),
        gte(effortEntries.day, range.from),
        lte(effortEntries.day, range.to),
      )),
  ]);
  return [
    ...jobRows.flatMap((row): EffortSourceRow[] => row.appliedAt ? [{
      type: 'job', id: row.id, day: dayOf(row.appliedAt), employer: row.company, position: row.title,
      place: row.location, source: row.source, status: row.status as Status,
    }] : []),
    ...entryRows.map((row): EffortSourceRow => ({
      type: 'entry', id: row.id, day: row.day, employer: row.employer, position: row.position,
      kind: row.kind as EffortKind, result: row.result,
    })),
  ];
}

/** One own record in a JSON export. Reuses the form's own rules for day, employer, position, kind and result. */
export const effortEntryFile = z.object({
  id: z.uuid(),
  ...effortEntryFields,
  createdAt: fileTime,
  updatedAt: fileTime,
});

/** The top-level `effortEntries` array in an export. Missing from files from before version 5. */
export const effortEntriesFile = z.array(effortEntryFile);
export type EffortEntryFile = z.infer<typeof effortEntryFile>;

export interface ExportedEffortEntry {
  id: string;
  day: string;
  employer: string;
  position: string;
  kind: EffortKind;
  result: string;
  createdAt: number;
  updatedAt: number;
}

/** Every live own effort record, in the same shape the import takes back. */
export async function exportEffortEntries(db: Db): Promise<ExportedEffortEntry[]> {
  const rows = await db.select({
    id: effortEntries.id, day: effortEntries.day, employer: effortEntries.employer,
    position: effortEntries.position, kind: effortEntries.kind, result: effortEntries.result,
    createdAt: effortEntries.createdAt, updatedAt: effortEntries.updatedAt,
  }).from(effortEntries)
    .where(isNull(effortEntries.deletedAt))
    .orderBy(asc(effortEntries.day), asc(effortEntries.employer), asc(effortEntries.createdAt), asc(effortEntries.id));
  return rows.map((row) => ({
    ...row,
    kind: row.kind as EffortKind,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  }));
}

/** One insert stays well under Postgres's 65,535 bind-parameter limit. */
const ENTRY_IMPORT_BATCH = 1_000;

/**
 * Puts parsed own effort records from a backup back on the report. Ids are kept, so importing the
 * same file again adds nothing, never overwrites changes made since, and never revives a deleted row.
 */
export async function importEffortEntriesParsed(
  db: Db,
  parsed: readonly EffortEntryFile[],
): Promise<{ added: number; skipped: number }> {
  const unique = [...new Map(parsed.map((entry) => [entry.id, entry])).values()];
  if (!unique.length) return { added: 0, skipped: 0 };
  let added = 0;
  for (let start = 0; start < unique.length; start += ENTRY_IMPORT_BATCH) {
    const batch = unique.slice(start, start + ENTRY_IMPORT_BATCH);
    const inserted = await db.insert(effortEntries)
      .values(batch.map(({ id, day, employer, position, kind, result, createdAt, updatedAt }) => ({
        id, day, employer, position, kind, result, createdAt, updatedAt,
      })))
      .onConflictDoNothing({ target: [effortEntries.userId, effortEntries.id] })
      .returning({ id: effortEntries.id });
    added += inserted.length;
  }
  return { added, skipped: parsed.length - added };
}

/**
 * Puts own effort records from a backup back on the report. Validates the whole list first, before
 * anything is written.
 */
export async function importEffortEntries(db: Db, input: unknown): Promise<{ added: number; skipped: number }> {
  return importEffortEntriesParsed(db, effortEntriesFile.parse(input));
}

/** What the CSV download asks for. Validated again on the server, like every action. */
export const effortCsvInput = z.object({
  from: effortDay,
  to: effortDay,
  lang: z.enum(EFFORT_LANGUAGES),
}).refine((value) => value.from <= value.to, { message: 'Check the date range.', path: ['to'] });
export type EffortCsvInput = z.infer<typeof effortCsvInput>;

/** The report as CSV text, with a UTF-8 byte order mark so spreadsheets read umlauts. */
export async function effortCsv(db: Db, input: EffortCsvInput): Promise<string> {
  const rows = await effortRows(db, input);
  return `\uFEFF${effortsCsv(formatEffortRows(rows, input.lang), input.lang)}`;
}
