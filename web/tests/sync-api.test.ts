import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { GET, POST } from '@/app/api/sync/route';
import { createDeviceTokenAction } from '@/lib/actions';
import { createDeviceToken, listDeviceTokens, revokeDeviceToken, verifyDeviceToken } from '@/lib/device-tokens';
import * as schema from '@/lib/db/schema';
import { syncPull } from '@shared/sync-protocol';
import { urlKey } from '@shared/job';
import { SYNC_CHANGE_KEYS, SYNC_COMPANY_META_KEYS, SYNC_HISTORY_KEYS, SYNC_JOB_KEYS, SYNC_PULL_KEYS } from '@shared/sync-contract';

const { getDb, viewer } = vi.hoisted(() => ({ getDb: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner: vi.fn(), getAuth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const memory = new PGlite();
const db = drizzle(memory, { schema });
beforeAll(async () => {
  await migrate(db, { migrationsFolder: 'drizzle' });
  getDb.mockReturnValue(db);
});
afterAll(() => memory.close());

const api = 'https://jobs.example.com/api/sync';
const mutation = { kind: 'delete', id: 'api-job', updatedAt: 1 };

function send(authorization?: string, body?: unknown) {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  if (body === undefined) return GET(new Request(api, { headers }));
  headers.set('content-type', 'application/json');
  return POST(new Request(api, { method: 'POST', headers, body: JSON.stringify(body) }));
}

it('authenticates every request and stops accepting a revoked device token', async () => {
  viewer.mockResolvedValue('nobody');
  expect((await send()).status).toBe(401);
  expect((await send(undefined, mutation)).status).toBe(401);
  viewer.mockResolvedValue('stranger');
  expect((await send()).status).toBe(401);

  const plain = await createDeviceToken(db, 'Test browser');
  const [stored] = await db.select().from(schema.deviceTokens);
  expect(stored.hash).toMatch(/^[a-f0-9]{64}$/);
  expect(stored.hash).not.toBe(plain);
  expect(stored.lastUsedAt).toBeNull();
  const auth = `Bearer ${plain}`;
  expect((await send(auth, { kind: 'delete', updatedAt: 1 })).status).toBe(400);
  expect((await send(auth, mutation)).status).toBe(200);
  expect(await (await send(auth)).json()).toMatchObject({ changes: [{ kind: 'delete', id: 'api-job' }] });
  expect((await listDeviceTokens(db))[0].lastUsedAt).toBeInstanceOf(Date);
  await revokeDeviceToken(db, stored.id);
  expect((await send(auth)).status).toBe(401);
  expect((await send(auth, mutation)).status).toBe(401);
});

const named = async (name: string) => (await listDeviceTokens(db)).find((device) => device.name === name)!;

it('refuses an MCP token, which would otherwise write without the confirmation', async () => {
  // Even with the owner's session in the same browser: the header decides alone.
  viewer.mockResolvedValue('owner');
  const auth = `Bearer ${await createDeviceToken(db, 'Agent', 'mcp')}`;
  const upsert = {
    kind: 'upsert',
    updatedAt: 1,
    job: { id: 'mcp-bypass', company: 'Acme', title: 'Developer', location: '', url: '', status: 'saved', history: [], createdAt: 1, notes: '' },
  };
  const before = await db.select().from(schema.jobs);

  for (const body of [undefined, upsert, { kind: 'delete', id: 'api-job', updatedAt: 2 }]) {
    expect((await send(auth, body)).status).toBe(401);
  }
  expect(await db.select().from(schema.jobs)).toEqual(before);
  expect(await named('Agent')).toMatchObject({ scope: 'mcp', lastUsedAt: null });

  expect((await send(`Bearer ${await createDeviceToken(db, 'Extension', 'sync')}`)).status).toBe(200);
});

it('creates the scope the owner chose and nothing for a scope it does not know', async () => {
  const create = (name: string, scope?: string) => {
    const form = new FormData();
    form.set('name', name);
    if (scope !== undefined) form.set('scope', scope);
    return createDeviceTokenAction(null, form);
  };

  for (const scope of [undefined, '', 'MCP', 'sync,mcp']) {
    expect(await create('Refused', scope)).toEqual({ message: 'Choose a token type.' });
  }
  expect(await named('Refused')).toBeUndefined();

  const created = await create('Chosen', 'mcp');
  expect(created).toMatchObject({ scope: 'mcp' });
  expect(await verifyDeviceToken(db, created.token!, 'sync')).toBeUndefined();
  expect(await verifyDeviceToken(db, created.token!, 'mcp')).toBeDefined();
});

it('migrates a token issued before scopes existed to sync only', async () => {
  const token = await createDeviceToken(db, 'Before the migration');
  const [{ hash }] = await db.select().from(schema.deviceTokens).where(eq(schema.deviceTokens.name, 'Before the migration'));
  // Back to the old table shape, holding the row an installed extension already has.
  await memory.exec('ALTER TABLE device_tokens DROP COLUMN scope');
  await memory.exec(readFileSync('drizzle/0019_device_token_scope.sql', 'utf8'));

  const [migrated] = await db.select().from(schema.deviceTokens).where(eq(schema.deviceTokens.hash, hash));
  expect(migrated.scope).toBe('sync');
  expect(await verifyDeviceToken(db, token, 'mcp')).toBeUndefined();
  expect(await verifyDeviceToken(db, token, 'sync')).toBeDefined();
});

it('also accepts an owner session and validates cursor and content type', async () => {
  viewer.mockResolvedValue('owner');
  expect((await GET(new Request(`${api}?cursor=-1`))).status).toBe(400);
  expect((await POST(new Request(api, { method: 'POST', body: JSON.stringify(mutation) }))).status).toBe(415);
  expect((await send(undefined, mutation)).status).toBe(200);
  const response = await send();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it('returns a stable database epoch on successive pulls', async () => {
  viewer.mockResolvedValue('owner');
  const first = syncPull.parse(await (await send()).json());
  expect(first.epoch).toMatch(/^[a-f0-9-]{36}$/);

  expect((await send(undefined, { ...mutation, id: 'epoch-test-job' })).status).toBe(200);
  const response = await GET(new Request(`${api}?cursor=${first.cursor}`));
  expect(response.status).toBe(200);
  const next = syncPull.parse(await response.json());
  expect(next.changes).toContainEqual({ kind: 'delete', id: 'epoch-test-job' });
  expect(next.epoch).toBe(first.epoch);
});

it('sends the extension only the pinned sync keys, whatever columns the jobs table gains', async () => {
  viewer.mockResolvedValue('owner');
  const job = {
    id: 'contract-job', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '', status: 'applied',
    appliedAt: 2, createdAt: 1, updatedAt: 2, notes: '', postingText: 'Pasted posting', history: [{ status: 'applied', at: 2 }],
    companyMeta: { industry: 'Logistics' }, requirements: ['Licence'], tasks: ['Deliver'],
  };
  expect((await send(undefined, { kind: 'upsert', job })).status).toBe(200);

  const pulled = await (await send()).json();
  const keys = (value: object) => Object.keys(value).sort();
  expect(keys(pulled)).toEqual(SYNC_PULL_KEYS);
  const change = pulled.changes.find((item: { job?: { id: string } }) => item.job?.id === 'contract-job');
  expect(keys(change)).toEqual(SYNC_CHANGE_KEYS.upsert);
  expect(keys(change.job)).toEqual(SYNC_JOB_KEYS);
  expect(keys(change.job.history[0])).toEqual(SYNC_HISTORY_KEYS);
});

it('gives back every synced value it was sent, through the database', async () => {
  viewer.mockResolvedValue('owner');
  const url = 'https://roundtrip.example/jobs/7?team=core';
  // A distinct value per key, so a field the server drops, swaps or defaults shows up.
  const job = {
    id: 'round-trip-job', company: 'Round Trip GmbH', title: 'Platform Engineer', location: 'Hamburg', url,
    urlKey: urlKey(url), source: 'Greenhouse', status: 'offer',
    appliedAt: 1_700_000_100_000, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_300_000, notes: 'Ask about the team',
    postingText: 'Senior Engineer\n\nWhat you will do.',
    companyMeta: {
      website: 'https://roundtrip.example/', industry: 'Software', size: '51–200', description: 'We build.',
      employmentType: 'Full-time', salary: 'EUR 70,000', workMode: 'Hybrid',
    },
    requirements: ['TypeScript', 'SQL'], tasks: ['Ship'],
    history: [{ status: 'applied', at: 1_700_000_100_000 }, { status: 'offer', at: 1_700_000_200_000 }],
  };
  expect(Object.keys(job).sort()).toEqual(SYNC_JOB_KEYS);
  expect(Object.keys(job.companyMeta).sort()).toEqual(SYNC_COMPANY_META_KEYS);
  expect((await send(undefined, { kind: 'upsert', job })).status).toBe(200);

  const pulled = syncPull.parse(await (await send()).json());
  expect(pulled.changes.find((change) => change.kind === 'upsert' && change.job.id === job.id)).toEqual({ kind: 'upsert', job });
});
