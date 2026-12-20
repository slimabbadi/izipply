import { describe, expect, it } from 'vitest';
import { getTableColumns, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import type { PgColumn } from 'drizzle-orm/pg-core';
import * as schema from '@/lib/db/schema';
import { backupJobs, importJobs } from '@/lib/jobs';
import { exportCalendarEntries, importCalendarEntries } from '@/lib/calendar';
import { exportEffortEntries, importEffortEntries } from '@/lib/efforts';
import { exportJobs, exportJson } from '@/lib/export';
import { dataSuite } from '../fixtures/data';

const { db } = dataSuite();

describe('export completeness', () => {
  const TABLES_NOT_EXPORTED: Record<string, string> = {
    job_aliases: 'sync bookkeeping: maps an extension-local job id to the server job',
    device_tokens: 'credentials for browsers; a restore must never revive a token',
    calendar_feeds: 'the private calendar subscription link; its token hash is a secret and a restore must never revive a link the owner already turned off',
    superseded_status_events: 'sync merge bookkeeping, rebuilt as the owner corrects history',
    emails: 'mail stays out by design; Gmail is the source and replies are found again',
    gmail_messages: 'cache of mail read from Gmail, refilled by the worker',
    gmail_account: 'the connected Gmail account and its encrypted refresh token',
    app_settings: 'instance settings (the sorters and their word rules, the accent colour, the Home layout) and the sync epoch, which must differ after a restore; follow-up templates travel at the top of the file. The accent follows the server and the extension, and the Home layout stays web-only, never a file',
    waitlist_signups: 'public sign-ups, not the owner’s job data',
    cloud_accounts: 'Cloud sign-in identities are separate from job backups',
    billing_records: 'server-managed payment state cannot be restored from a job backup',
    billing_references: 'internal Paddle identifiers for routing adjustments',
    pairing_codes: 'one-time codes that die in ten minutes; a restore must never revive one',
    mcp_proposals: 'agent suggestions waiting for approval; nothing in them is the owner’s data until accepted',
    interview_invitations: 'calendars read from mail, web-only like the schedule; the interview the owner adds is exported with the job, the offer itself is not',
    interview_invitation_decisions: 'the owner’s per-job choices about invitations (linked interview, applied start, dismissal), web-only; the linked interview is exported with the job',
    job_views: 'when the owner last opened each job on the web, display-only for reply markers; never synced or exported',
  };
  const COLUMNS_NOT_EXPORTED: Record<string, string> = {
    ...Object.fromEntries(['jobs', 'job_activities', 'job_references', 'job_prep_notes', 'status_events', 'calendar_entries', 'effort_entries']
      .map((name) => [name + '.user_id', 'Assigned by the server for the signed-in account'])),
    'jobs.deleted_at': 'deleted jobs stay out of the file; the column only marks them',
    'jobs.purged_at': 'an erased job is deleted too, so it stays out of the file',
    'jobs.trashed_at': 'the server\'s Trash clock for a deleted job, which stays out of the file with it',
    'jobs.revision': 'sync cursor, assigned by the server on every write',
    'effort_entries.deleted_at': 'deleted effort entries stay out of the file; the column only marks them',
    'job_activities.id': 'regenerated on import',
    'job_activities.job_id': 'the row nests under its job in the file',
    'job_activities.created_at': 'regenerated on import',
    'job_activities.updated_at': 'regenerated on import',
    'job_references.job_id': 'the row nests under its job in the file',
    'job_references.updated_at': 'regenerated on import',
    'job_prep_notes.id': 'regenerated on import',
    'job_prep_notes.job_id': 'the row nests under its job in the file',
    'job_prep_notes.updated_at': 'regenerated on import',
    'status_events.id': 'regenerated on import',
    'status_events.job_id': 'the row nests under its job in the file',
  };
  /** Values the import accepts as they are, where a made-up string would be refused or rewritten. */
  const VALID: Record<string, unknown> = {
    'jobs.status': 'applied',
    'jobs.applied_at': new Date('2026-12-01T12:00:00Z'),
    'jobs.url': 'https://sentinel.example/job',
    'jobs.url_key': 'sentinel.example/job',
    'jobs.company_meta': { website: 'https://sentinel.example/' },
    'jobs.requirements': ['Sentinel requirement'],
    'jobs.tasks': ['Sentinel task'],
    'jobs.arrangement': 'remote',
    'job_activities.kind': 'interview',
    'job_activities.time': '14:30',
    'job_references.contacts': [{ name: 'Sentinel Contact', role: 'Recruiter', email: 'sentinel@example.de' }],
    'calendar_entries.time': '14:30',
    'status_events.at': new Date('2026-12-01T12:00:00Z'),
  };

  const tables = Object.values(schema).filter((value) => is(value, PgTable)) as PgTable[];
  const exported = ['jobs', 'job_activities', 'job_references', 'job_prep_notes', 'status_events', 'calendar_entries', 'effort_entries'];
  const name = (table: PgTable) => getTableConfig(table).name;
  const columnsOf = (table: PgTable) => Object.entries(getTableColumns(table))
    .map(([key, column]) => ({ key, column, id: `${name(table)}.${column.name}` }));

  it('has no table or column that is neither exported nor explained', () => {
    const names = tables.map(name);
    expect(names.filter((table) => !exported.includes(table) && !(table in TABLES_NOT_EXPORTED)),
      'Export these tables in web/lib/export.ts and the import, or list them in TABLES_NOT_EXPORTED with a reason').toEqual([]);
    const ids = new Set(tables.flatMap((table) => columnsOf(table).map(({ id }) => id)));
    expect([...Object.keys(TABLES_NOT_EXPORTED), ...exported].filter((table) => !names.includes(table)),
      'A table named here no longer exists').toEqual([]);
    expect(Object.keys(COLUMNS_NOT_EXPORTED).filter((id) => !ids.has(id)),
      'A column named here no longer exists').toEqual([]);
  });

  it('exports every column of the exported tables, and the import takes each one back', async () => {
    let n = 0;
    const jobId = 'sentinel-jobs-id';
    const sentinel = (table: string, column: PgColumn) => {
      const id = `${table}.${column.name}`;
      if (id in VALID) return VALID[id];
      if (column.name === 'user_id') return '00000000-0000-0000-0000-000000000000';
      if (table !== 'jobs' && column.name === 'job_id') return jobId;
      n++;
      if (column.enumValues) return column.enumValues[n % column.enumValues.length];
      if (column.columnType === 'PgUUID') return crypto.randomUUID();
      if (column.columnType === 'PgDateString') return new Date(Date.UTC(2026, 2, 10 + n)).toISOString().slice(0, 10);
      if (column.columnType === 'PgTimestamp') return new Date(1_800_000_000_000 + n * 60_000);
      if (column.dataType === 'array') return [`sentinel-${table}-${column.name}`];
      if (column.dataType === 'boolean') return true;
      return column.dataType === 'string' ? `sentinel-${table}-${column.name}` : n;
    };
    const rows = (table: PgTable) => Object.fromEntries(columnsOf(table)
      .filter(({ id }) => !['jobs.deleted_at', 'jobs.trashed_at', 'jobs.purged_at', 'effort_entries.deleted_at'].includes(id))
      .map(({ key, column }) => [key, sentinel(name(table), column)]));
    const seeded = exported.map((table) => tables.find((candidate) => name(candidate) === table)!);
    const values = new Map(seeded.map((table) => [name(table), rows(table)]));
    for (const table of seeded) await db.insert(table).values(values.get(name(table))!);

    /** An object somewhere in the file holds this key with this value. */
    const present = (node: unknown, key: string, expected: unknown): boolean =>
      !!node && typeof node === 'object' &&
      ((key in node && JSON.stringify((node as Record<string, unknown>)[key]) === JSON.stringify(expected)) ||
        Object.values(node).some((child) => present(child, key, expected)));
    const missing = (file: unknown) => seeded.flatMap((table) => columnsOf(table)
      .filter(({ id }) => !(id in COLUMNS_NOT_EXPORTED))
      .flatMap(({ key, id }) => {
        const value = values.get(name(table))![key];
        return present(file, key, value instanceof Date ? value.getTime() : value) ? [] : [id];
      }));

    const now = new Date('2026-12-12T10:00:00Z');
    const first = JSON.parse(exportJson(
      await exportJobs(db), now, undefined, await exportCalendarEntries(db), await exportEffortEntries(db),
    ));
    expect(missing(first), 'Not in the export: add each to web/lib/export.ts and the import, or to COLUMNS_NOT_EXPORTED with a reason').toEqual([]);

    // eslint-disable-next-line jobfill/no-job-hard-delete -- reset the isolated export fixture before restoring it
    await db.delete(schema.jobs);
    await db.delete(schema.calendarEntries);
    await db.delete(schema.effortEntries);
    await importJobs(db, backupJobs.parse(first.applications));
    await importCalendarEntries(db, first.calendarEntries);
    await importEffortEntries(db, first.effortEntries);
    const second = JSON.parse(exportJson(
      await exportJobs(db), now, undefined, await exportCalendarEntries(db), await exportEffortEntries(db),
    ));
    expect(missing(second), 'Not restored by the import: a backup would lose these').toEqual([]);
  });
});
