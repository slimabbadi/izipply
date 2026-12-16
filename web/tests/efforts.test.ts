import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import {
  addEffortEntry, deleteEffortEntry, effortCsv, effortCsvInput, effortEntriesFile, effortEntryFile, effortEntryInput,
  effortRows, exportEffortEntries, importEffortEntries, readEffortEntry, updateEffortEntry,
} from '@/lib/efforts';
import {
  EFFORT_LANGUAGES, effortMonthRange, effortRangeLabel, effortTexts, effortsCsv, effortsHref, formatEffortRows,
  resolveEffortParams,
} from '@/lib/efforts-report';
import type { EffortJobRow, EffortSourceRow } from '@/lib/efforts-report';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob, setStatus } from '@/lib/jobs';
import { exportJson, EXPORT_VERSION } from '@/lib/export';
import { testDatabase } from './fixtures/database';

const queries: string[] = [];
const db = testDatabase(queries);
const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };

async function addJobRow(
  company: string,
  appliedAt: Date | null,
  status: 'applied' | 'saved' = appliedAt ? 'applied' : 'saved',
) {
  return (await addJob(db, { ...blank, company, title: 'Developer', location: 'Berlin', appliedAt }, status)).id;
}

const entry = (over: Record<string, unknown> = {}) => effortEntryInput.parse({
  day: '2026-12-14', employer: 'Acme GmbH', position: 'Frontend Engineer', kind: 'application', result: '', ...over,
});

describe('effort records: validation and mutating paths', () => {
  it('validates every field, trims and defaults, and reports one plain message', () => {
    expect(effortEntryInput.parse({
      day: '2026-12-14', employer: '  Acme GmbH  ', position: '  Developer  ', kind: 'call',
    })).toEqual({
      day: '2026-12-14', employer: 'Acme GmbH', position: 'Developer', kind: 'call', result: '',
    });
    for (const bad of [
      { day: '2026-12-14', employer: '', kind: 'other' },
      { day: '2026-12-14', employer: '   ', kind: 'other' },
      { day: '2026-12-14', employer: 'x'.repeat(201), kind: 'other' },
      { day: '2026-12-14', employer: 'Bad\u0000name', kind: 'other' },
      { day: '2026-12-14', employer: 'Acme', position: 'x'.repeat(201), kind: 'other' },
      { day: '2026-12-14', employer: 'Acme', position: 'Bad\u0000position', kind: 'other' },
      { day: '2026-12-14', employer: 'Acme', result: 'x'.repeat(201), kind: 'other' },
      { day: '2026-12-14', employer: 'Acme', result: 'Bad\u0000result', kind: 'other' },
      { day: '2026-12-14', employer: 'Acme', kind: 'coffee' },
      { day: '2026-02-30', employer: 'Acme', kind: 'other' },
      { day: '14-12-2026', employer: 'Acme', kind: 'other' },
      { day: '0000-01-01', employer: 'Acme', kind: 'other' },
      { day: '1899-12-31', employer: 'Acme', kind: 'other' },
      { day: '2200-01-01', employer: 'Acme', kind: 'other' },
    ]) expect(effortEntryInput.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);

    expect(readEffortEntry(new FormData())).toEqual({ message: 'Pick a date.' });
    const missingEmployer = new FormData();
    missingEmployer.set('day', '2026-12-14');
    missingEmployer.set('employer', '');
    missingEmployer.set('kind', 'other');
    expect(readEffortEntry(missingEmployer)).toEqual({ message: 'Add an employer.' });
    const badKind = new FormData();
    badKind.set('day', '2026-12-14');
    badKind.set('employer', 'Acme GmbH');
    badKind.set('kind', 'coffee');
    expect(readEffortEntry(badKind)).toEqual({ message: 'Choose a kind.' });
    const form = new FormData();
    form.set('day', '2026-12-14');
    form.set('employer', 'Acme GmbH');
    form.set('position', 'Developer');
    form.set('kind', 'fair');
    form.set('result', 'Good talks');
    expect(readEffortEntry(form)).toEqual({
      data: { day: '2026-12-14', employer: 'Acme GmbH', position: 'Developer', kind: 'fair', result: 'Good talks' },
    });
  });

  it('adds, edits and soft-deletes one own record; deleted rows stay and refuse later changes', async () => {
    expect(await addEffortEntry(db, entry())).toBe(true);
    const [added] = await db.select().from(schema.effortEntries);
    expect(added).toMatchObject({
      day: '2026-12-14', employer: 'Acme GmbH', position: 'Frontend Engineer', kind: 'application',
      result: '', deletedAt: null,
    });

    expect(await updateEffortEntry(db, added!.id, entry({
      employer: 'Acme AG', day: '2026-12-15', kind: 'call', result: 'They asked for a CV',
    }))).toBe(true);
    expect((await db.select().from(schema.effortEntries))[0]).toMatchObject({
      day: '2026-12-15', employer: 'Acme AG', kind: 'call', result: 'They asked for a CV',
    });

    expect(await updateEffortEntry(db, '00000000-0000-4000-8000-000000000000', entry())).toBe(false);
    expect(await updateEffortEntry(db, 'not-a-uuid', entry())).toBe(false);
    expect(await deleteEffortEntry(db, '00000000-0000-4000-8000-000000000000')).toBe(false);
    expect(await deleteEffortEntry(db, 'not-a-uuid')).toBe(false);

    expect(await deleteEffortEntry(db, added!.id)).toBe(true);
    expect(await deleteEffortEntry(db, added!.id)).toBe(false);
    expect(await updateEffortEntry(db, added!.id, entry())).toBe(false);
    // Soft delete: the row is still there as a marker, hidden from the report and the export.
    const [marker] = await db.select().from(schema.effortEntries);
    expect(marker?.id).toBe(added!.id);
    expect(marker?.deletedAt).toBeInstanceOf(Date);
    expect(await exportEffortEntries(db)).toEqual([]);
    expect(await effortRows(db, { from: '2026-12-01', to: '2026-12-31' })).toEqual([]);
  });
});

describe('effort report rows', () => {
  const december = { from: '2026-12-01', to: '2026-12-31' };

  it('lists applied jobs and own records in range, leaves out saved, deleted and deleted own rows', async () => {
    const applied = await addJobRow('Acme GmbH', new Date('2026-12-02T10:00:00Z'));
    await db.update(schema.jobs).set({ source: 'Greenhouse' }).where(eq(schema.jobs.id, applied));
    await setStatus(db, applied, 'interviewing', new Date('2026-12-05T10:00:00Z'));
    await addJobRow('Saved Co', null, 'saved');
    const gone = await addJobRow('Gone Co', new Date('2026-12-03T10:00:00Z'));
    await deleteJob(db, gone);
    const before = await addJobRow('Before Co', new Date('2026-11-30T22:59:59Z')); // 30 Nov 23:59:59 CET
    const after = await addJobRow('After Co', new Date('2026-12-31T23:00:00Z')); // 1 Jan 00:00 CET
    const edgeStart = await addJobRow('Start Co', new Date('2026-11-30T23:00:00Z')); // 1 Dec 00:00 CET
    const edgeEnd = await addJobRow('End Co', new Date('2026-12-31T22:59:59Z')); // 31 Dec 23:59:59 CET
    await addEffortEntry(db, entry({ day: '2026-12-04', employer: 'Fair Co', kind: 'fair', result: 'Nice' }));
    const removed = entry({ day: '2026-12-06', employer: 'Removed Entry' });
    await addEffortEntry(db, removed);
    const [removedRow] = await db.select({ id: schema.effortEntries.id }).from(schema.effortEntries)
      .where(sql`${schema.effortEntries.employer} = 'Removed Entry'`);
    await deleteEffortEntry(db, removedRow!.id);
    await addEffortEntry(db, entry({ day: '2026-11-30', employer: 'Too early' }));
    await addEffortEntry(db, entry({ day: '2027-01-01', employer: 'Too late' }));

    const rows = await effortRows(db, december);
    const names = rows.map((row) => row.employer).sort();
    expect(names).toEqual(['Acme GmbH', 'End Co', 'Fair Co', 'Start Co']);
    expect(names).not.toContain('Saved Co');
    expect(names).not.toContain('Gone Co');
    expect(names).not.toContain('Removed Entry');
    expect(rows.find((row) => row.id === before)).toBeUndefined();
    expect(rows.find((row) => row.id === after)).toBeUndefined();
    expect(rows.find((row) => row.id === edgeStart)).toMatchObject({ day: '2026-12-01' });
    expect(rows.find((row) => row.id === edgeEnd)).toMatchObject({ day: '2026-12-31' });
    expect(rows.find((row) => row.id === applied)).toMatchObject({
      type: 'job', day: '2026-12-02', employer: 'Acme GmbH', position: 'Developer', place: 'Berlin',
      source: 'Greenhouse', status: 'interviewing',
    });
    expect(rows.find((row) => row.employer === 'Fair Co')).toMatchObject({
      type: 'entry', day: '2026-12-04', position: 'Frontend Engineer', kind: 'fair', result: 'Nice',
    });

    // The owner's zone decides the day across midnight: 23:30 UTC on 12 Dec is 13 Dec in Berlin.
    const late = await addJobRow('Late Co', new Date('2026-12-12T23:30:00Z'));
    expect((await effortRows(db, { from: '2026-12-12', to: '2026-12-12' })).some((row) => row.id === late)).toBe(false);
    expect((await effortRows(db, { from: '2026-12-13', to: '2026-12-13' })).find((row) => row.id === late))
      .toMatchObject({ day: '2026-12-13' });
  });

  it('reads the report in two narrow queries without deleted rows or unneeded columns', async () => {
    const live = await addJobRow('Live Co', new Date('2026-12-02T10:00:00Z'));
    const gone = await addJobRow('Gone Co', new Date('2026-12-03T10:00:00Z'));
    await deleteJob(db, gone);
    await addEffortEntry(db, entry({ day: '2026-12-04', employer: 'Entry Co' }));
    queries.length = 0;

    const rows = await effortRows(db, december);
    expect(rows.map((row) => row.employer).sort()).toEqual(['Entry Co', 'Live Co']);
    expect(rows.find((row) => row.id === live)).toBeDefined();
    expect(queries).toHaveLength(2);
    for (const query of queries) expect(query).toMatch(/^select/i);
    const selected = queries.map((query) => query.slice(0, query.indexOf(' from '))).join('\n');
    expect(selected).not.toMatch(/"(notes|url|url_key|posting_text|company_meta|requirements|tasks|revision)"/);
    expect(queries.join('\n')).toMatch(/at time zone/);
    expect(queries.join('\n')).not.toMatch(/Gone Co/);
    const jobQuery = queries.find((query) => /"jobs"/.test(query))!;
    expect(jobQuery).toMatch(/"jobs"\."deleted_at" is null/);
    expect(jobQuery).toMatch(/"jobs"\."applied_at" is not null/);
    expect(jobQuery).toMatch(/"jobs"\."applied_at" >= \(\$/);
    const entryQuery = queries.find((query) => /"effort_entries"/.test(query))!;
    expect(entryQuery).toMatch(/"effort_entries"\."deleted_at" is null/);
    expect(entryQuery).toMatch(/"effort_entries"\."day" >= \(?\$/);
  });

  it('formats results and kinds in German and English and orders rows by day then employer', () => {
    const make = (id: string, employer: string, day: string): EffortJobRow => ({
      type: 'job', id, day, employer, position: 'Developer', place: 'Berlin', source: 'Greenhouse', status: 'applied',
    });
    const raw: EffortSourceRow[] = [
      { ...make('b', 'Beta', '2026-12-02'), status: 'rejected' },
      { ...make('a', 'Alpha', '2026-12-02'), status: 'interviewing' },
      { ...make('c', 'Gamma', '2026-12-01'), status: 'offer', source: '' },
      { ...make('d', 'Delta', '2026-12-03'), status: 'withdrawn' },
      { type: 'entry', id: 'e', day: '2026-12-04', employer: 'Fair', position: '', kind: 'agency', result: 'Called back' },
    ];
    const de = formatEffortRows(raw, 'de');
    expect(de.map((row) => [row.day, row.employer, row.result])).toEqual([
      ['2026-12-01', 'Gamma', 'Zusage'],
      ['2026-12-02', 'Alpha', 'Vorstellungsgespräch'],
      ['2026-12-02', 'Beta', 'Absage'],
      ['2026-12-03', 'Delta', 'Zurückgezogen'],
      ['2026-12-04', 'Fair', 'Called back'],
    ]);
    expect(de[0]).toMatchObject({ date: '01.12.2026', how: 'Direkt / Sonstiges', jobId: 'c' });
    expect(de[4]).toMatchObject({ date: '04.12.2026', how: 'Agentur', place: '' });
    expect(de[4]!.entry).toEqual({
      id: 'e', day: '2026-12-04', employer: 'Fair', position: '', kind: 'agency', result: 'Called back',
    });
    expect(de[0]).not.toHaveProperty('entryId');

    const en = formatEffortRows(raw, 'en');
    expect(en.map((row) => [row.employer, row.result, row.how])).toEqual([
      ['Gamma', 'Offer', 'Direct / Other'],
      ['Alpha', 'Interview', 'Greenhouse'],
      ['Beta', 'Rejected', 'Greenhouse'],
      ['Delta', 'Withdrawn', 'Greenhouse'],
      ['Fair', 'Called back', 'Agency'],
    ]);
    expect(en[0]).toMatchObject({ date: '1 Dec 2026' });

    expect(effortRangeLabel({ from: '2026-12-01', to: '2026-12-31' }, 'de')).toBe('01.12.2026 – 31.12.2026');
    expect(effortRangeLabel({ from: '2026-12-01', to: '2026-12-01' }, 'en')).toBe('1 Dec 2026');
    expect(effortTexts('de').sheetTitle).toBe('Eigenbemühungen');
    expect(EFFORT_LANGUAGES).toEqual(['de', 'en']);
  });

  it('builds CSV through the shared formula-safe helper in either language', async () => {
    const rows: EffortSourceRow[] = [
      {
        type: 'job', id: 'j1', day: '2026-12-02', employer: '=SUM(A1)', position: '-2+3', place: 'Berlin, "Mitte"',
        source: '@cmd', status: 'applied',
      },
      {
        type: 'entry', id: 'e1', day: '2026-12-03', employer: 'Müller & Söhne\nGmbH', position: '', kind: 'call',
        result: '+49 30 1234',
      },
    ];
    const de = effortsCsv(formatEffortRows(rows, 'de'), 'de');
    const lines = de.split('\r\n');
    expect(lines[0]).toBe('Datum,Arbeitgeber,Stelle,Ort,Kontakt,Ergebnis');
    expect(lines[1]).toBe("2026-12-02,'=SUM(A1),'-2+3,\"Berlin, \"\"Mitte\"\"\",'@cmd,Offen");
    expect(lines[2]).toBe('2026-12-03,"Müller & Söhne\nGmbH",,,Telefonat,\'+49 30 1234');
    const en = effortsCsv(formatEffortRows(rows, 'en'), 'en');
    expect(en.split('\r\n')[0]).toBe('Date,Employer,Position,Place,How,Result');

    // The download action's helper adds the byte order mark spreadsheets need for umlauts.
    await addEffortEntry(db, entry({ day: '2026-12-04', employer: 'Müller GmbH', position: '=HYPERLINK("x")' }));
    const csv = await effortCsv(db, effortCsvInput.parse({ from: '2026-12-01', to: '2026-12-31', lang: 'de' }));
    expect(csv.startsWith('\uFEFFDatum,Arbeitgeber')).toBe(true);
    expect(csv).toContain(`Müller GmbH,"'=HYPERLINK(""x"")"`);
    await db.delete(schema.effortEntries);
  });
});

describe('effort URL state', () => {
  const today = '2026-12-16';

  it('resolves a month or a from/to range, defaults to the current month and keeps German default', () => {
    expect(resolveEffortParams({}, today)).toEqual({
      from: '2026-12-01', to: '2026-12-31', lang: 'de', month: '2026-12',
    });
    expect(resolveEffortParams({ month: '2026-02' }, today)).toEqual({
      from: '2026-02-01', to: '2026-02-28', lang: 'de', month: '2026-02',
    });
    expect(resolveEffortParams({ month: ['2028-02'] }, today)).toMatchObject({ from: '2028-02-01', to: '2028-02-29' });
    expect(resolveEffortParams({ from: '2026-11-01', to: '2026-11-30', lang: 'en' }, today)).toEqual({
      from: '2026-11-01', to: '2026-11-30', lang: 'en', month: '2026-11',
    });
    expect(resolveEffortParams({ from: '2026-11-02', to: '2026-11-30', lang: 'fr' }, today)).toEqual({
      from: '2026-11-02', to: '2026-11-30', lang: 'de', month: '',
    });
    expect(resolveEffortParams({ from: '2026-11-30', to: '2026-11-01' }, today)).toMatchObject({
      from: '2026-12-01', to: '2026-12-31',
    });
    expect(resolveEffortParams({ month: '2026-13', from: '2026-10-01', to: '2026-10-31' }, today)).toMatchObject({
      from: '2026-10-01', to: '2026-10-31',
    });
    expect(resolveEffortParams({ month: '2026-02-30' }, today)).toMatchObject({ from: '2026-12-01' });
    expect(effortMonthRange('1899-12')).toBeNull();
    expect(effortMonthRange('2200-01')).toBeNull();
    expect(effortMonthRange('1900-01')).toEqual({ from: '1900-01-01', to: '1900-01-31' });
    expect(effortMonthRange('2199-12')).toEqual({ from: '2199-12-01', to: '2199-12-31' });
    expect(effortMonthRange('2026-13')).toBeNull();
  });

  it('builds clean links for a month or a range and a language', () => {
    expect(effortsHref({ from: '2026-12-01', to: '2026-12-31', month: '2026-12', lang: 'de' }, 'en'))
      .toBe('/analytics/efforts?month=2026-12&lang=en');
    expect(effortsHref({ from: '2026-11-02', to: '2026-11-30', month: '', lang: 'en' }, 'de'))
      .toBe('/analytics/efforts?from=2026-11-02&to=2026-11-30&lang=de');
  });
});

describe('effort export and import', () => {
  it('exports live own records, imports them once, and re-importing the same file changes nothing', async () => {
    await addEffortEntry(db, entry({ day: '2026-12-14', employer: 'Acme GmbH', result: 'No answer yet' }));
    await addEffortEntry(db, entry({ day: '2026-12-15', employer: 'Beta AG', kind: 'call', position: '', result: 'Call back' }));
    const removed = entry({ day: '2026-12-16', employer: 'Removed' });
    await addEffortEntry(db, removed);
    const [removedRow] = await db.select({ id: schema.effortEntries.id }).from(schema.effortEntries)
      .where(sql`${schema.effortEntries.employer} = 'Removed'`);
    await deleteEffortEntry(db, removedRow!.id);

    const exported = await exportEffortEntries(db);
    expect(exported).toHaveLength(2);
    expect(effortEntriesFile.safeParse(exported).success).toBe(true);
    expect(await db.$count(schema.effortEntries)).toBe(3);

    const file = JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z'), undefined, [], exported));
    expect(file).toMatchObject({ format: 'jobfill-jobs', version: EXPORT_VERSION, effortEntries: exported });
    expect(EXPORT_VERSION).toBe(5);

    await db.delete(schema.effortEntries);
    expect(await importEffortEntries(db, file.effortEntries)).toEqual({ added: 2, skipped: 0 });
    expect(await importEffortEntries(db, file.effortEntries)).toEqual({ added: 0, skipped: 2 });
    expect(await db.$count(schema.effortEntries)).toBe(2);
    expect(await exportEffortEntries(db)).toEqual(exported);

    // An edit after the first import stays; the older copy in the file must not overwrite it.
    const first = (await exportEffortEntries(db))[0]!;
    await updateEffortEntry(db, first.id, {
      day: first.day, employer: 'Changed here', position: first.position, kind: first.kind, result: first.result,
    });
    expect(await importEffortEntries(db, file.effortEntries)).toEqual({ added: 0, skipped: 2 });
    expect((await exportEffortEntries(db)).find((row) => row.id === first.id)?.employer).toBe('Changed here');
  });

  it('does not revive a deleted row when an older file is imported back', async () => {
    await addEffortEntry(db, entry({ day: '2026-12-14', employer: 'Keep Deleted' }));
    const file = await exportEffortEntries(db);
    const id = file[0]!.id;
    expect(await deleteEffortEntry(db, id)).toBe(true);

    expect(await importEffortEntries(db, file)).toEqual({ added: 0, skipped: 1 });
    expect(await exportEffortEntries(db)).toEqual([]);
    const [row] = await db.select().from(schema.effortEntries);
    expect(row).toMatchObject({ id });
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });

  it('validates the whole imported list before writing anything', async () => {
    const valid = {
      id: '11111111-1111-4111-8111-111111111111', day: '2026-12-14', employer: 'Acme GmbH',
      position: 'Developer', kind: 'application', result: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    };
    expect(effortEntryFile.safeParse(valid).success).toBe(true);
    const bad = [
      { ...valid, employer: '' },
      { ...valid, employer: 'x'.repeat(201) },
      { ...valid, employer: 'Nul\u0000byte' },
      { ...valid, position: 'x'.repeat(201) },
      { ...valid, position: 'Bad\u0000position' },
      { ...valid, result: 'x'.repeat(201) },
      { ...valid, result: 'Bad\u0000result' },
      { ...valid, kind: 'coffee' },
      { ...valid, day: '2026-02-30' },
      { ...valid, day: '0000-01-01' },
      { ...valid, day: '2200-01-01' },
      { ...valid, id: 'not-a-uuid' },
      { ...valid, createdAt: 1e20 },
      { ...valid, createdAt: Infinity },
      { ...valid, createdAt: NaN },
      { ...valid, updatedAt: -1 },
      { ...valid, updatedAt: 8_640_000_000_000_001 },
    ];
    for (const file of bad) {
      expect(effortEntriesFile.safeParse([valid, file]).success).toBe(false);
      await expect(importEffortEntries(db, [valid, file])).rejects.toThrow();
      expect(await db.$count(schema.effortEntries)).toBe(0);
    }
  });

  it('imports more records than one Postgres insert can bind', async () => {
    const many = Array.from({ length: 1_500 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      day: '2026-12-14', employer: `Employer ${index + 1}`, position: '', kind: 'other', result: '',
      createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
    }));
    expect(await importEffortEntries(db, many)).toEqual({ added: 1_500, skipped: 0 });
    expect(await db.$count(schema.effortEntries)).toBe(1_500);
    expect(queries.filter((query) => /insert into "effort_entries"/i.test(query))).toHaveLength(2);
  });
});
