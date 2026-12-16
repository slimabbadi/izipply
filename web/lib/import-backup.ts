import { calendarEntriesFile, importCalendarEntriesParsed } from './calendar';
import { effortEntriesFile, importEffortEntriesParsed } from './efforts';
import { backupJobs, importJobsIn, writeJobs } from './jobs';
import { rematchCached } from './emails';
import { currentJudge } from './judge';
import { importFollowUpTemplates } from './template-store';
import type { Db } from './db';

export type ImportOutcome = { ok: true; message: string } | { ok: false; message: string };

/**
 * Validates the whole file before writing anything: a damaged job list, calendar entry or effort
 * entry refuses every part, and jobs, calendar entries and effort entries commit in one transaction
 * under the writeJobs lock.
 */
export async function importBackupData(
  db: Db,
  input: { applications: unknown; templates?: unknown; calendarEntries?: unknown; effortEntries?: unknown },
): Promise<ImportOutcome> {
  const parsed = backupJobs.safeParse(input.applications);
  if (!parsed.success) return { ok: false, message: 'The job list in this backup is damaged, so nothing was imported.' };
  const entries = calendarEntriesFile.safeParse(input.calendarEntries ?? []);
  if (!entries.success) return { ok: false, message: 'The calendar entries in this backup are damaged, so nothing was imported.' };
  const efforts = effortEntriesFile.safeParse(input.effortEntries ?? []);
  if (!efforts.success) return { ok: false, message: 'The effort entries in this backup are damaged, so nothing was imported.' };
  // One transaction under the writeJobs lock: a failed calendar or effort insert rolls the imported jobs back too.
  const {
    jobResult: { added, skipped, filled }, calendarResult, effortResult,
  } = await writeJobs(db, async (tx) => ({
    jobResult: await importJobsIn(tx, parsed.data),
    calendarResult: await importCalendarEntriesParsed(tx, entries.data),
    effortResult: await importEffortEntriesParsed(tx, efforts.data),
  }));
  // Imported before the pages are refreshed, so Settings shows what the file brought.
  const templatesResult = input.templates === undefined ? undefined : await importFollowUpTemplates(db, input.templates);
  await rematchCached(db, undefined, await currentJudge(db));
  let message = `Added ${added} ${added === 1 ? 'job' : 'jobs'}.`;
  if (skipped) message += ` ${skipped} ${skipped === 1 ? 'was' : 'were'} already here.`;
  if (filled) message += ` Posting details, schedule and preparation were added where they were missing, for ${filled} of ${skipped === 1 ? 'it' : 'them'}.`;
  if (calendarResult.added) {
    message += ` Added ${calendarResult.added} calendar ${calendarResult.added === 1 ? 'entry' : 'entries'}.`;
  }
  if (effortResult.added) {
    message += ` Added ${effortResult.added} effort ${effortResult.added === 1 ? 'entry' : 'entries'}.`;
  }
  if (templatesResult === 'imported') message += ' Follow-up templates were imported.';
  if (templatesResult === 'invalid') message += ' The follow-up templates in the file are damaged, so the ones here were kept.';
  return { ok: true, message };
}
