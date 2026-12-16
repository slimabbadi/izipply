import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { addJob, backupJobs, deleteJob, importJobs, listJobs, setStatus } from '@/lib/jobs';
import { addPrepNote } from '@/lib/prep';
import { exportJobs, exportJson } from '@/lib/export';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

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
