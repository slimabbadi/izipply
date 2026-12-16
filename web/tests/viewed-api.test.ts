import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/jobs/[id]/viewed/route';
import * as schema from '@/lib/db/schema';
import { backupJobs, importJobs, jobCard, listJobCards } from '@/lib/jobs';
import { testDatabase } from './fixtures/database';

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const db = testDatabase();
beforeEach(() => getDb.mockReturnValue(db));

const view = (id: string, body: string) =>
  POST(new Request('https://jobs.example.com/viewed', { method: 'POST', body }), { params: Promise.resolve({ id }) });

it('records a view of any job a backup can import, however long its id', async () => {
  const id = 'x'.repeat(201);
  const at = Date.parse('2026-12-01T08:00:00Z');
  await importJobs(db, backupJobs.parse([{ id, company: 'Acme', title: 'Engineer', status: 'applied', createdAt: at, updatedAt: at }]));
  await db.insert(schema.emails).values({
    id: 'mail', jobId: id, subject: 'Reply', state: 'pending', kind: 'received', from: '', excerpt: '', phrase: '',
    receivedAt: new Date(at), filedAt: new Date(at),
  });

  expect((await view(id, JSON.stringify({ through: new Date(at).toISOString() }))).status).toBe(204);
  expect((await listJobCards(db)).map(jobCard)[0]!.newReplies).toBe(0);
});

it('records nothing without a filing time, or for a job that is not there', async () => {
  for (const body of ['', '{}', '{"through":"yesterday"}']) expect((await view('any', body)).status).toBe(400);
  expect((await view('gone', '{"through":"2026-12-01T08:00:00.000Z"}')).status).toBe(404);
  expect(await db.select().from(schema.jobViews)).toEqual([]);
});
