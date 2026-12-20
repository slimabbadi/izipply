import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { addEffortEntry, deleteEffortEntry, effortEntryInput, exportEffortEntries } from '@/lib/efforts';
import { addJob } from '@/lib/jobs';
import { testDatabase } from './fixtures/database';
import { POST } from '@/app/api/import/route';
import { IMPORT_FAILED, IMPORT_INVALID_JSON, IMPORT_NOT_BACKUP, IMPORT_TOO_LARGE, MAX_IMPORT_BYTES } from '@/lib/import-limits';

// The boundaries are mocked (who is signed in, Next's cache); the database and the route are real.
const { viewer, revalidatePath } = vi.hoisted(() => ({ viewer: vi.fn(), revalidatePath: vi.fn() }));
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner: vi.fn(), getAuth: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const api = 'https://jobs.example.com/api/import';
const blank = { company: '', title: 'Developer', location: '', url: '', notes: '', appliedAt: null };
const job = (id: string, company = 'Import Co') => ({
  id, company, title: 'Developer', status: 'applied', notes: '', createdAt: 1, updatedAt: 1,
  history: [{ status: 'applied', at: 1 }],
});
const entry = {
  id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-14',
  time: null, notes: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
};
const effort = {
  id: '22222222-2222-4222-8222-222222222222', day: '2026-12-14', employer: 'Acme GmbH', position: 'Developer',
  kind: 'application', result: '', createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000,
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request(api, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://jobs.example.com',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

beforeEach(() => {
  viewer.mockReset();
  viewer.mockResolvedValue('owner');
  revalidatePath.mockReset();
  delete process.env.SITE_LANDING_ONLY;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the backup import route', () => {
  it('refuses a stranger, a cross-origin request, a wrong content type and landing-only mode before writing', async () => {
    const file = { format: 'jobfill-jobs', applications: [job('guarded')] };
    viewer.mockResolvedValue('nobody');
    let response = await post(file);
    expect(response.status).toBe(401);
    viewer.mockResolvedValue('stranger');
    expect((await post(file)).status).toBe(401);

    viewer.mockResolvedValue('owner');
    response = await post(file, { origin: 'https://evil.example' });
    expect(response.status).toBe(403);
    expect((await post(file, { origin: 'null' })).status).toBe(403);
    expect((await post(file, { 'content-type': 'text/plain' })).status).toBe(415);
    vi.stubEnv('SITE_LANDING_ONLY', '1');
    expect((await post(file)).status).toBe(404);
    vi.unstubAllEnvs();
    expect(await db.$count(schema.jobs)).toBe(0);

    // The ordinary own-origin request, with the forwarded host a proxy sets, is allowed.
    expect((await post(file, { 'x-forwarded-host': 'jobs.example.com' })).status).toBe(200);
    expect(await db.$count(schema.jobs)).toBe(1);
  });

  it('reports a damaged file or wrong format without writing anything', async () => {
    expect(await (await post('{not json')).json()).toEqual({ error: IMPORT_INVALID_JSON });
    expect(await (await post({ format: 'something-else', applications: [] })).json()).toEqual({ error: IMPORT_NOT_BACKUP });
    expect((await post('{not json')).status).toBe(400);
    expect((await post({ format: 'something-else', applications: [] })).status).toBe(400);

    for (const [body, message] of [
      [{ format: 'jobfill-jobs', applications: [{ ...job('bad-job'), createdAt: 1e20 }] }, 'The job list in this backup is damaged, so nothing was imported.'],
      [{ format: 'jobfill-jobs', applications: [job('good-job')], calendarEntries: [{ ...entry, day: '2200-01-01' }] }, 'The calendar entries in this backup are damaged, so nothing was imported.'],
      [{ format: 'jobfill-jobs', applications: [job('good-job')], effortEntries: [{ ...effort, employer: 'Nul\u0000byte' }] }, 'The effort entries in this backup are damaged, so nothing was imported.'],
      [{ format: 'jobfill-jobs', applications: [job('good-job')], effortEntries: [{ ...effort, kind: 'coffee' }] }, 'The effort entries in this backup are damaged, so nothing was imported.'],
      [{ format: 'jobfill-jobs', applications: [job('good-job')], effortEntries: [{ ...effort, day: '2200-01-01' }] }, 'The effort entries in this backup are damaged, so nothing was imported.'],
    ] as const) {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: message });
    }
    expect(await db.$count(schema.jobs)).toBe(0);
    expect(await db.$count(schema.calendarEntries)).toBe(0);
    expect(await db.$count(schema.effortEntries)).toBe(0);
  });

  it('imports a valid backup in one transaction and answers with what was imported', async () => {
    const response = await post({ format: 'jobfill-jobs', applications: [job('api-import-job')], calendarEntries: [entry] });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ message: 'Added 1 job. Added 1 calendar entry.' });
    expect(await db.$count(schema.jobs)).toBe(1);
    expect(await db.$count(schema.calendarEntries)).toBe(1);
    expect(await db.select({ title: schema.calendarEntries.title }).from(schema.calendarEntries)
      .where(eq(schema.calendarEntries.id, entry.id))).toEqual([{ title: 'Career fair' }]);
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');

    const duplicate = await post({ format: 'jobfill-jobs', applications: [job('api-import-job')], calendarEntries: [entry] });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ message: 'Added 0 jobs. 1 was already here.' });
    expect(await db.$count(schema.jobs)).toBe(1);
    expect(await db.$count(schema.calendarEntries)).toBe(1);
  });

  it('validates every job and calendar timestamp before importing any of it', async () => {
    const goodJob = job('validated-job');
    for (const badEntry of [
      { ...entry, title: '' },
      { ...entry, title: 'Nul\u0000byte' },
      { ...entry, notes: 'Nul\u0000byte' },
      { ...entry, day: '0000-01-01' },
      { ...entry, day: '2200-01-01' },
      { ...entry, createdAt: 1e20 },
      { ...entry, createdAt: -8_640_000_000_000_000 },
      { ...entry, updatedAt: 8_640_000_000_000_001 },
    ]) {
      const response = await post({ format: 'jobfill-jobs', applications: [goodJob], calendarEntries: [badEntry] });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'The calendar entries in this backup are damaged, so nothing was imported.' });
      expect(await db.$count(schema.jobs)).toBe(0);
      expect(await db.$count(schema.calendarEntries)).toBe(0);
    }

    for (const jobWithBadTime of [
      { ...goodJob, appliedAt: 1e20 },
      { ...goodJob, createdAt: 1e20 },
      { ...goodJob, updatedAt: -8_640_000_000_000_000 },
      { ...goodJob, history: [{ status: 'applied', at: 1e20 }] },
      { ...goodJob, activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: '', completedAt: 1e20 }] },
      { ...goodJob, prepNotes: [{ notes: 'Round', questions: '', createdAt: 8_640_000_000_000_001 }] },
    ]) {
      const response = await post({ format: 'jobfill-jobs', applications: [jobWithBadTime], calendarEntries: [entry] });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'The job list in this backup is damaged, so nothing was imported.' });
      expect(await db.$count(schema.jobs)).toBe(0);
      expect(await db.$count(schema.calendarEntries)).toBe(0);
    }
  });

  it('rolls imported jobs back when the calendar insert really fails', async () => {
    db.markSchemaMutating();
    await db.execute(sql`ALTER TABLE calendar_entries
      ADD CONSTRAINT reject_calendar_import CHECK (title <> 'Career fair')`);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await post({ format: 'jobfill-jobs', applications: [job('rollback-job')], calendarEntries: [entry] });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: IMPORT_FAILED });
    } finally {
      logged.mockRestore();
    }
    expect(await db.$count(schema.jobs)).toBe(0);
    expect(await db.$count(schema.calendarEntries)).toBe(0);
  });

  it('stops reading a streamed body as soon as it passes the limit', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        if (pulled > MAX_IMPORT_BYTES * 2) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await POST(new Request(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://jobs.example.com' },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' }));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: IMPORT_TOO_LARGE });
    expect(pulled).toBeLessThanOrEqual(MAX_IMPORT_BYTES + 2 * chunk.byteLength);
    expect(await db.$count(schema.jobs)).toBe(0);
  });

  it('round-trips own effort records through the export and import route, keeping deleted rows deleted', async () => {
    await addEffortEntry(db, effortEntryInput.parse({
      day: '2026-12-14', employer: 'Acme GmbH', position: 'Frontend Engineer', kind: 'fair', result: 'Good talks',
    }));
    await addEffortEntry(db, effortEntryInput.parse({ day: '2026-12-15', employer: 'Removed GmbH', kind: 'call' }));
    const [removed] = await db.select({ id: schema.effortEntries.id }).from(schema.effortEntries)
      .where(eq(schema.effortEntries.employer, 'Removed GmbH'));
    await deleteEffortEntry(db, removed!.id);
    const exported = await exportEffortEntries(db);
    expect(exported).toHaveLength(1);
    const file = {
      format: 'jobfill-jobs', version: 5, exportedAt: '2026-12-12T10:00:00.000Z',
      applications: [], calendarEntries: [], effortEntries: exported,
    };

    // Empty the table to prove the import path restores the rows from the file.
    await db.delete(schema.effortEntries);
    const response = await post(file);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Added 0 jobs. Added 1 effort entry.' });
    expect(await exportEffortEntries(db)).toEqual(exported);
    expect(await db.$count(schema.effortEntries)).toBe(1);

    // Importing again adds nothing; a row deleted here stays deleted even when an older file is imported.
    expect(await (await post(file)).json()).toEqual({ message: 'Added 0 jobs.' });
    const [live] = await exportEffortEntries(db);
    await deleteEffortEntry(db, live!.id);
    expect(await (await post(file)).json()).toEqual({ message: 'Added 0 jobs.' });
    expect(await exportEffortEntries(db)).toEqual([]);
    expect(await db.$count(schema.effortEntries)).toBe(1);
  });

  it('rolls imported jobs back when the effort insert really fails', async () => {
    db.markSchemaMutating();
    await db.execute(sql`ALTER TABLE effort_entries
      ADD CONSTRAINT reject_effort_import CHECK (employer <> 'Acme GmbH')`);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await post({
        format: 'jobfill-jobs', applications: [job('effort-rollback-job')], effortEntries: [effort],
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: IMPORT_FAILED });
    } finally {
      logged.mockRestore();
    }
    expect(await db.$count(schema.jobs)).toBe(0);
    expect(await db.$count(schema.effortEntries)).toBe(0);
  });

  it('leaves an existing job alone when the same backup is imported twice', async () => {
    await addJob(db, { ...blank, company: 'Existing' }, 'applied');
    const file = { format: 'jobfill-backup', applications: [job('again-job')] };
    expect((await post(file)).status).toBe(200);
    const second = await post(file);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ message: 'Added 0 jobs. 1 was already here.' });
  });
});
