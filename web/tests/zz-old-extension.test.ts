import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '@/lib/db/schema';
import { GET, POST } from '@/app/api/sync/route';
import { createDeviceToken } from '@/lib/device-tokens';
import { writeAccent, readAccent } from '@/lib/accent-store';

const { getDb, viewer, storage } = vi.hoisted(() => ({ getDb: vi.fn(), viewer: vi.fn(), storage: new Map<string, unknown>() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner: vi.fn(), getAuth: vi.fn() }));
vi.mock('@/lib/live', () => ({ CHANNEL: {}, notify: vi.fn(async () => undefined) }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: {
      get: async (keys: string | string[]) => Object.fromEntries([keys].flat().map((k) => [k, structuredClone(storage.get(k))])),
      set: async (items: Record<string, unknown>) => { for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v)); },
    } },
    alarms: { create: vi.fn() },
  },
}));

const memory = new PGlite();
const db = drizzle(memory, { schema });
beforeAll(async () => { await migrate(db, { migrationsFolder: 'drizzle' }); getDb.mockReturnValue(db); });
afterAll(() => memory.close());

it('the extension build from origin/master syncs against this branch’s server, whatever accent the server holds', async () => {
  viewer.mockResolvedValue('nobody');
  const token = await createDeviceToken(db, 'Old extension');
  const wire: string[] = [];
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    wire.push(init.method + ' ' + (init.method === 'POST' ? JSON.parse(String(init.body)).kind : url.search));
    const request = new Request(url, { method: init.method, headers, body: init.body as string | undefined });
    return init.method === 'POST' ? POST(request) : GET(request);
  });
  // The server's owner picked a colour before the old extension ever connects.
  await writeAccent(db, 'rose', Date.now());
  const before = await readAccent(db);

  const old = await import('/tmp/claude-1000/-home-slim--t3-worktrees-jobfill-t3-1c425b12-b1d8ff5c3702700f/81c49cc2-7fd5-4315-b481-9737a2b9b08d/scratchpad/old/src/lib/sync-client');
  await old.configureSync('https://jobs.example.com', token);
  const saved = await old.editLocalApplication({ kind: 'record', job: { company: 'Acme', title: 'Developer', location: '', url: 'https://acme.example/jobs/9', urlKey: 'acme.example/jobs/9', source: 'x' }, status: 'applied' });
  await old.kickSync();

  expect(await old.getSyncStatus()).toMatchObject({ enabled: true, pending: 0, error: undefined });
  // Its push reached the server, and a pull from a second client sees it.
  const pulled = await (await GET(new Request('https://jobs.example.com/api/sync?cursor=0', { headers: { authorization: 'Bearer ' + token } }))).json();
  expect(pulled.changes.map((c: any) => c.job?.id)).toContain(saved!.id);
  expect(pulled.accent).toMatchObject({ value: 'rose' });
  // The server changes under it and the old extension pulls the change; accents are not its business.
  await old.kickSync();
  expect(await readAccent(db)).toEqual(before);
  expect(storage.get('accent')).toBeUndefined();
  console.log('WIRE', JSON.stringify(wire));
  console.log('OLD STATUS', JSON.stringify(await old.getSyncStatus()));
});
