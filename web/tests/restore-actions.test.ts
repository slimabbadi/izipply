import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob } from '@/lib/jobs';

// The boundaries are mocked (who is signed in, Next's cache); the database and the actions are real.
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn(), getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const { restoreTrashAction } = await import('@/lib/actions');
const { bulkRestoreJobsAction } = await import('@/lib/bulk-actions');
const { rematchCached } = await import('@/lib/emails');

const restores = [
  ['Restore in Trash', (id: string) => restoreTrashAction(id), true],
  ['Restore of several jobs', (id: string) => bulkRestoreJobsAction([id]), { restored: expect.any(Array) }],
] as const;

describe.each(restores)('%s', (_name, restore, answer) => {
  let jobId: string;

  beforeEach(async () => {
    const at = new Date(Date.now() - 86_400_000);
    jobId = (await addJob(db, { company: 'Acme', title: 'Developer', location: '', url: '', notes: '', appliedAt: at }, 'applied')).id;
    await deleteJob(db, jobId);
    // Mail that arrived while the job was in Trash: one downloaded and unclaimed, one kept as a found application.
    await db.insert(schema.gmailMessages).values({
      id: 'cached', from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      text: 'Wir haben uns für andere Kandidaten entschieden.', receivedAt: at, fetchedAt: at,
    });
    await db.insert(schema.emails).values({
      id: 'found', from: 'HR <jobs@acme.de>', subject: 'Thanks', excerpt: 'Acme', receivedAt: at,
      kind: 'received', phrase: '', company: 'Acme', state: 'found',
    });
    expect(await rematchCached(db)).toBe(0);
  });

  it('files the mail that arrived while the job was in Trash', async () => {
    expect(await restore(jobId)).toEqual(answer);

    const filed = await db.select({ id: schema.emails.id, jobId: schema.emails.jobId, state: schema.emails.state })
      .from(schema.emails).orderBy(schema.emails.id);
    expect(filed).toEqual([{ id: 'cached', jobId, state: expect.not.stringMatching('found') }, { id: 'found', jobId, state: 'accepted' }]);
  });

  it('still restores the job when matching the mail fails, and says nothing of the error to the browser', async () => {
    db.markSchemaMutating();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    // A settings read is the first thing a rematch needs after the cached mail.
    await db.execute('DROP TABLE app_settings');

    expect(await restore(jobId)).toEqual(answer);

    expect((await db.select().from(schema.jobs))[0].deletedAt).toBeNull();
    expect(logged).toHaveBeenCalledWith('Could not match cached mail after restoring from Trash:', expect.any(String));
  });
});
