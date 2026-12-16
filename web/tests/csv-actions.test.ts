import { beforeEach, expect, it, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import { listJobs } from '@/lib/jobs';

// The boundaries are mocked; the database, the writes and the actions are real.
const requireOwner = vi.hoisted(() => vi.fn());
const rematchCached = vi.hoisted(() => vi.fn());
const currentJudge = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());
const db = testDatabase();

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner, getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));
vi.mock('@/lib/emails', () => ({
  acceptEmail: vi.fn(), addFound: vi.fn(), foundEmailEvidence: vi.fn(),
  ignoreFound: vi.fn(), ignoreEmail: vi.fn(), rematchCached,
}));
vi.mock('@/lib/judge', () => ({
  currentJudge, availableJudges: () => [], chooseJudge: vi.fn(),
}));

const actions = await import('@/lib/actions');
const input = {
  headers: ['Company', 'Role', 'Salary', 'Arrangement', 'Tags', 'Favourite'],
  rows: [{ line: 2, cells: ['Acme', 'Developer', '90k €', 'hybrid', 'Frontend, Berlin', 'yes'] }],
  mapping: { company: 0, title: 1, salary: 2, arrangement: 3, tags: 4, favourite: 5 },
  withStatus: false,
};

beforeEach(() => {
  requireOwner.mockReset();
  requireOwner.mockResolvedValue(undefined);
  rematchCached.mockReset();
  rematchCached.mockResolvedValue(0);
  currentJudge.mockReset();
  currentJudge.mockResolvedValue('words');
  redirect.mockReset();
});

it('previews a spreadsheet without writing anything', async () => {
  const result = await actions.previewCsvImportAction(input);
  expect(result).toMatchObject({ ok: true, preview: { total: 1, ready: 1, rejected: [], duplicates: [] } });
  expect(await listJobs(db)).toEqual([]);
});

it('imports a spreadsheet and reports the new web fields', async () => {
  const result = await actions.importCsvAction(input);
  expect(result).toMatchObject({ ok: true, result: { added: 1, saved: 1, rejected: [], duplicates: [] } });
  expect(await listJobs(db)).toEqual([
    expect.objectContaining({
      company: 'Acme', title: 'Developer', salary: '90k €', arrangement: 'hybrid',
      tags: ['Frontend', 'Berlin'], favourite: true, status: 'saved',
    }),
  ]);
});

it('refuses invalid input or a mapping with neither company nor role', async () => {
  expect(await actions.previewCsvImportAction({ nope: true })).toEqual({
    ok: false, message: 'That file is too large or not a spreadsheet.',
  });
  expect(await actions.importCsvAction({ ...input, mapping: { notes: 0 } })).toEqual({
    ok: false, message: 'Map a Company or Role column before importing.',
  });
});
