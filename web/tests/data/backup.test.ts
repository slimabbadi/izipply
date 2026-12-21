import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { addJob, backupJobs, deleteJob, getJob, importJobs, listJobs, setStatus } from '@/lib/jobs';
import { addPrepNote } from '@/lib/prep';
import { exportJobs, exportJson } from '@/lib/export';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();
const fileJob = (id: string, over: Record<string, unknown> = {}) => ({
  id, company: `Firma ${id}`, title: 'Entwickler', location: '', url: '', urlKey: '', source: '',
  status: 'saved' as const, notes: '', createdAt: 1, updatedAt: 1, history: [], ...over,
});

describe('jobs', () => {
  it('imports a backup once, and does not revive deleted jobs', async () => {
    const backup = backupJobs.parse([
      { id: 'b1', company: 'Acme', title: 'Dev', status: 'applied', appliedAt: 1, createdAt: 1, updatedAt: 1, history: [{ status: 'applied', at: 1 }] },
    ]);
    expect(await importJobs(db, backup)).toEqual({ added: 1, skipped: 0, filled: 0 });
    await deleteJob(db, 'b1');
    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await listJobs(db)).toEqual([]);
  });

  it('checks duplicates once per multi-job import, not once per job', async () => {
    const file = (prefix: string, count: number) => backupJobs.parse(Array.from({ length: count }, (_, index) =>
      fileJob(`${prefix}-${index}`, {
        company: `${prefix} Firma ${index}`,
        url: index % 2 ? `https://${prefix}.example/jobs/${index}` : '',
        createdAt: index + 1,
        updatedAt: index + 1,
        history: [{ status: 'saved' as const, at: index + 1 }],
      })));

    queries.length = 0;
    expect(await importJobs(db, file('small', 2))).toEqual({ added: 2, skipped: 0, filled: 0 });
    expect(queries.filter((query) => /^select .* from "jobs"/i.test(query))).toHaveLength(2);
    expect(queries.filter((query) => /order by "jobs"\."updated_at" desc/i.test(query))).toHaveLength(1);

    queries.length = 0;
    expect(await importJobs(db, file('large', 25))).toEqual({ added: 25, skipped: 0, filled: 0 });
    // One live-duplicate read and one existing-id read for the whole backup, whatever its size.
    expect(queries.filter((query) => /^select .* from "jobs"/i.test(query))).toHaveLength(2);
    expect(queries.filter((query) => /order by "jobs"\."updated_at" desc/i.test(query))).toHaveLength(1);
    // Child history goes in as one batched insert, not one per row.
    expect(queries.filter((query) => /^insert into "status_events"/i.test(query))).toHaveLength(1);
  });

  it('resolves aliases, twins and soft-deleted jobs while importing, and re-imports idempotently', async () => {
    const existing = (await addJob(db, {
      ...blank, company: 'Müller GmbH', title: 'Senior Engineer', url: 'https://mueller.example/jobs/1',
    }, 'saved')).id;
    const gone = (await add('Gone Co', 'Developer', 'saved'));
    await deleteJob(db, gone);
    await db.insert(schema.jobAliases).values({ id: 'old-device-id', jobId: existing });
    const backup = backupJobs.parse([
      fileJob('old-device-id', { company: 'Other', title: 'Other' }),
      fileJob('twin-by-role', { company: 'MUELLER GMBH', title: 'Senior   Engineer' }),
      fileJob('twin-by-url', { company: 'Different', title: 'Different', url: 'https://www.mueller.example/jobs/1/apply' }),
      fileJob('after-deleted', { company: 'Gone Co', title: 'Developer' }),
      fileJob('new-one', { company: 'Neue Firma', title: 'Entwickler' }),
      fileJob('new-one-twin', { company: 'neue   firma', title: 'ENTWICKLER' }),
    ]);
    queries.length = 0;

    expect(await importJobs(db, backup)).toEqual({ added: 2, skipped: 4, filled: 0 });
    expect(queries.filter((query) => /^select .* from "jobs"/i.test(query))).toHaveLength(2);
    const aliases = Object.fromEntries((await db.select().from(schema.jobAliases)).map((alias) => [alias.id, alias.jobId]));
    expect(aliases).toEqual({
      'old-device-id': existing,
      'twin-by-role': existing,
      'twin-by-url': existing,
      'new-one-twin': 'new-one',
    });
    expect((await listJobs(db)).map((job) => job.id).sort()).toEqual([existing, 'after-deleted', 'new-one'].sort());

    // Importing the same file again is a no-op, using the preloaded maps only.
    queries.length = 0;
    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 6, filled: 0 });
    expect(queries.filter((query) => /^select .* from "jobs"/i.test(query))).toHaveLength(2);
    expect(Object.fromEntries((await db.select().from(schema.jobAliases)).map((alias) => [alias.id, alias.jobId]))).toEqual(aliases);
  });

  it('batches child rows for new jobs, and a later duplicate row still finds them', async () => {
    const at = Date.parse('2026-12-10T09:00:00Z');
    const activity = { kind: 'follow-up' as const, day: '2026-12-14', time: null, notes: 'Nudge' };
    const prep = { notes: 'Reread', questions: 'Ask', createdAt: at };
    const backup = backupJobs.parse([
      fileJob('batch-1', { company: 'Batch Co', title: 'Developer', activities: [activity], prepNotes: [prep] }),
      fileJob('batch-2', {
        company: 'batch co', title: 'developer', createdAt: 2, updatedAt: 2, activities: [activity], prepNotes: [prep],
      }),
    ]);
    queries.length = 0;

    expect(await importJobs(db, backup)).toEqual({ added: 1, skipped: 1, filled: 0 });
    expect(await db.$count(schema.jobActivities, eq(schema.jobActivities.jobId, 'batch-1'))).toBe(1);
    expect(await db.$count(schema.jobPrepNotes, eq(schema.jobPrepNotes.jobId, 'batch-1'))).toBe(1);
    expect(queries.filter((query) => /^insert into "job_activities"/i.test(query))).toHaveLength(1);
    expect(queries.filter((query) => /^insert into "job_prep_notes"/i.test(query))).toHaveLength(1);
  });

  it('exports and imports the undated flag on history events, and treats an old backup without it as dated', async () => {
    const old = fileJob('old-backup', {
      company: 'Alte Firma', title: 'Bäcker', status: 'rejected', appliedAt: 1_000,
      history: [
        { status: 'applied', at: 1_000 },
        { status: 'rejected', at: 2_000 },
      ],
    });
    expect(await importJobs(db, backupJobs.parse([old]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    const imported = (await getJob(db, 'old-backup'))!;
    expect(imported.events).toEqual([
      expect.objectContaining({ status: 'applied', at: new Date(1_000), undated: false }),
      expect.objectContaining({ status: 'rejected', at: new Date(2_000), undated: false }),
    ]);
    // The dated event's wire shape has no undated key.
    const [datedExport] = await exportJobs(db);
    expect(datedExport!.history).toEqual([
      { status: 'applied', at: 1_000 },
      { status: 'rejected', at: 2_000 },
    ]);

    const undated = fileJob('undated-backup', {
      company: 'Neue Firma', title: 'Entwickler', status: 'rejected', appliedAt: 1_000,
      history: [
        { status: 'applied', at: 1_000 },
        { status: 'rejected', at: 2_000, undated: true },
        // A hand-edited flag on a non-response status cannot store an undated event.
        { status: 'withdrawn', at: 3_000, undated: true },
      ],
    });
    expect(await importJobs(db, backupJobs.parse([undated]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect((await getJob(db, 'undated-backup'))!.events).toEqual([
      expect.objectContaining({ status: 'applied', undated: false }),
      expect.objectContaining({ status: 'rejected', undated: true }),
      expect.objectContaining({ status: 'withdrawn', undated: false }),
    ]);

    const exported = await exportJobs(db);
    const kept = exported.find((job) => job.id === 'undated-backup')!;
    expect(kept.history).toEqual([
      { status: 'applied', at: 1_000 },
      { status: 'rejected', at: 2_000, undated: true },
      { status: 'withdrawn', at: 3_000 },
    ]);
    expect(JSON.stringify(kept.history)).not.toMatch(/"undated":false/);

    // A backup written from that export round-trips the flag.
    // eslint-disable-next-line jobfill/no-job-hard-delete -- the test empties the table to prove the import restores it; no device syncs here
    await db.delete(schema.jobs);
    await importJobs(db, backupJobs.parse(JSON.parse(exportJson(exported, new Date('2026-12-12T10:00:00Z'))).applications));
    expect((await getJob(db, 'undated-backup'))!.events.find((event) => event.status === 'rejected')!.undated).toBe(true);
  });

  it('exports live jobs with notes and history but no email, in a file the import takes back', async () => {
    const kept = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Dev', url: 'https://acme.io/jobs/1', notes: 'Ask about visa',
      salary: '80–95k €', arrangement: 'remote', tags: ['Frontend', 'Berlin'], favourite: true,
    }, 'saved')).id;
    await setStatus(db, kept, 'applied', new Date('2030-01-02T09:00:00Z'));
    await db.update(schema.jobs).set({ postingText: 'Pasted posting' }).where(eq(schema.jobs.id, kept));
    await addPrepNote(db, kept, { notes: 'Reread the posting', questions: 'Ask about on-call' });
    await deleteJob(db, await add('Gone'));
    await db.insert(schema.emails).values({
      id: 'mail', jobId: kept, subject: 'Private subject', excerpt: 'private excerpt', state: 'accepted', kind: 'received',
      receivedAt: new Date('2026-12-03'), from: 'hr@acme.io', phrase: '',
    });
    queries.length = 0;

    const exported = await exportJobs(db);
    // Jobs, history, references, activities and prep notes: one narrow query each.
    expect(queries.filter((query) => /^select/i.test(query))).toHaveLength(5);
    expect(queries.join('\n')).not.toMatch(/"(emails|gmail_messages)"/);
    expect(exported).toEqual([expect.objectContaining({
      id: kept, company: 'Acme', notes: 'Ask about visa', postingText: 'Pasted posting', status: 'applied', appliedAt: Date.parse('2030-01-02T09:00:00Z'),
      salary: '80–95k €', arrangement: 'remote', tags: ['Frontend', 'Berlin'], favourite: true,
      history: [expect.objectContaining({ status: 'saved' }), { status: 'applied', at: Date.parse('2030-01-02T09:00:00Z') }],
      prepNotes: [expect.objectContaining({ notes: 'Reread the posting', questions: 'Ask about on-call', createdAt: expect.any(Number) })],
    })]);
    expect(JSON.stringify(exported)).not.toMatch(/Gone|Private subject|private excerpt|hr@acme/);

    const file = JSON.parse(exportJson(exported, new Date('2026-12-12T10:00:00Z')));
    expect(file).toMatchObject({ format: 'jobfill-jobs', version: 5, exportedAt: '2026-12-12T10:00:00.000Z', calendarEntries: [], effortEntries: [] });
    // Nothing was saved on Settings, so the starter text is not written as the owner's own.
    expect(file).not.toHaveProperty('templates');
    await db.delete(schema.emails);
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- the test empties the table to prove an import restores it; no device syncs here
    await db.delete(schema.jobs);
    expect(await importJobs(db, backupJobs.parse(file.applications))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await exportJobs(db)).toEqual(exported);
  });
});
