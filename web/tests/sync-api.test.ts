import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET, POST } from '@/app/api/sync/route';
import { GET as notificationsGET } from '@/app/api/notifications/route';
import { createDeviceTokenAction } from '@/lib/actions';
import { moveJobs } from '@/lib/bulk';
import { createDeviceToken, listDeviceTokens, revokeDeviceToken, verifyDeviceToken } from '@/lib/device-tokens';
import * as schema from '@/lib/db/schema';
import { freshDb } from './pglite';
import { syncPull } from '@shared/sync-protocol';
import { urlKey } from '@shared/job';
import {
  SYNC_ACCENT_KEYS, SYNC_ACCENT_MUTATION_KEYS, SYNC_CHANGE_KEYS, SYNC_COMPANY_META_KEYS, SYNC_HISTORY_KEYS, SYNC_JOB_KEYS, SYNC_PULL_KEYS,
} from '@shared/sync-contract';
import { ACCENTS } from '@shared/accent';
import { readAccent } from '@/lib/accent-store';
import { saveAccentAction } from '@/lib/actions';

const { getDb, viewer } = vi.hoisted(() => ({ getDb: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner: vi.fn(), getAuth: vi.fn() }));
vi.mock('@/lib/live', () => ({ CHANNEL: { sync: 'sync', changed: 'changed' }, notify: vi.fn(async () => undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { memory, db } = freshDb();
beforeAll(async () => {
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
  expect((await POST(new Request(api, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...mutation, pad: 'x'.repeat(520 * 1024) }),
  }))).status).toBe(413);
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
  // `undid` is a write-only marker on an undo push, never stored or sent back in a pull.
  const pulledKeys = SYNC_JOB_KEYS.filter((key) => key !== 'undid');
  expect(keys(pulled)).toEqual(SYNC_PULL_KEYS);
  const change = pulled.changes.find((item: { job?: { id: string } }) => item.job?.id === 'contract-job');
  expect(keys(change)).toEqual(SYNC_CHANGE_KEYS.upsert);
  expect(keys(change.job)).toEqual(pulledKeys);
  // `undated` is optional and omitted when false, so a dated event carries the other history keys.
  expect(keys(change.job.history[0])).toEqual(SYNC_HISTORY_KEYS.filter((key) => key !== 'undated'));
});

it('pulls the undated flag only on an undated history event', async () => {
  viewer.mockResolvedValue('owner');
  const appliedAt = 1_700_000_000_000;
  const job = {
    id: 'undated-api-job', company: 'Undated API Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
    status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: appliedAt, notes: '',
    history: [{ status: 'applied', at: appliedAt }],
  };
  expect((await send(undefined, { kind: 'upsert', job })).status).toBe(200);
  await moveJobs(db, [job.id], 'rejected', true);

  const pulled = await (await send()).json() as { changes: { job?: { id: string; history: object[] } }[] };
  const events = pulled.changes.find((change) => change.job?.id === job.id)!.job!.history;
  const keys = (value: object) => Object.keys(value).sort();
  expect(events).toHaveLength(2);
  expect(keys(events[0]!)).toEqual(['at', 'status']);
  expect(keys(events[1]!)).toEqual(['at', 'status', 'undated']);
  expect(events[1]).toMatchObject({ status: 'rejected', undated: true });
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
  expect(Object.keys(job).sort()).toEqual(SYNC_JOB_KEYS.filter((key) => key !== 'undid'));
  expect(Object.keys(job.companyMeta).sort()).toEqual(SYNC_COMPANY_META_KEYS);
  expect((await send(undefined, { kind: 'upsert', job })).status).toBe(200);

  const pulled = syncPull.parse(await (await send()).json());
  expect(pulled.changes.find((change) => change.kind === 'upsert' && change.job.id === job.id)).toEqual({ kind: 'upsert', job });
});

it('authorizes notifications like sync, with the owner session or a sync token, and returns only the pinned keys', async () => {
  const feed = (authorization?: string) => {
    const headers = new Headers();
    if (authorization) headers.set('authorization', authorization);
    return notificationsGET(new Request('https://jobs.example.com/api/notifications', { headers }));
  };

  viewer.mockResolvedValue('nobody');
  expect((await feed()).status).toBe(401);
  viewer.mockResolvedValue('stranger');
  expect((await feed()).status).toBe(401);
  viewer.mockResolvedValue('owner');
  const mcp = `Bearer ${await createDeviceToken(db, 'Notifications agent', 'mcp')}`;
  expect((await feed(mcp)).status).toBe(401);
  const syncToken = `Bearer ${await createDeviceToken(db, 'Notifications browser', 'sync')}`;
  const answer = await feed(syncToken);
  expect(answer.status).toBe(200);
  // The extension compares this with its own version to say when it is out of date.
  expect(answer.headers.get('x-izipply-version')).toBe('dev');

  viewer.mockResolvedValue('owner');
  await db.delete(schema.emails);
  const job = {
    id: 'notify-job', company: 'Notify Co', title: 'Mail Dev', location: '', url: '', urlKey: '', source: '', status: 'applied',
    appliedAt: 2, createdAt: 1, updatedAt: 2, notes: '', history: [{ status: 'applied', at: 2 }],
  };
  expect((await send(undefined, { kind: 'upsert', job })).status).toBe(200);
  const receivedAt = new Date('2026-12-12T10:00:00Z');
  await db.insert(schema.emails).values([
    {
      id: 'notify-reply', from: 'HR <hr@secret.test>', subject: 'Secret subject', excerpt: 'private excerpt',
      receivedAt, kind: 'rejected', phrase: '', state: 'pending', jobId: 'notify-job',
    },
    {
      id: 'notify-open', from: 'jobs@other.test', subject: 'Another secret', excerpt: 'more private',
      receivedAt: new Date('2026-12-12T09:00:00Z'), kind: 'unsorted', phrase: '', state: 'pending',
      jobId: null, company: 'Leaked Co', role: 'Leaked Role',
    },
  ]);

  const response = await feed();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('etag')).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(['events', 'total']);
  expect(body.total).toBe(2);
  const [linked, unlinked] = body.events;
  expect(Object.keys(linked).sort()).toEqual(['at', 'company', 'id', 'jobId', 'kind', 'title', 'type']);
  expect(linked).toMatchObject({
    type: 'reply', kind: 'rejected', company: 'Notify Co', title: 'Mail Dev', jobId: 'notify-job', at: receivedAt.getTime(),
  });
  // A reply with no known job carries no company or title, and no mail content crosses the wire.
  expect(Object.keys(unlinked).sort()).toEqual(['at', 'id', 'kind', 'type']);
  expect(JSON.stringify(body)).not.toMatch(/notify-reply|Secret|private|secret\.test|Leaked/);
});

it('answers notifications with a strong ETag and 304 for a matching If-None-Match, after auth', async () => {
  viewer.mockResolvedValue('owner');
  await db.delete(schema.emails);
  const now = new Date('2026-12-12T10:00:00Z');
  const email = (id: string) => ({
    id, from: 'HR <hr@secret.test>', subject: 'Hidden', excerpt: 'hidden', receivedAt: now,
    kind: 'rejected' as const, phrase: '', state: 'pending' as const, jobId: null,
  });
  await db.insert(schema.emails).values(email('etag-email'));
  const url = 'https://jobs.example.com/api/notifications';
  const get = (headers: Record<string, string> = {}) => notificationsGET(new Request(url, { headers }));

  const first = await get();
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  const etag = first.headers.get('etag');
  expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
  const body = await first.text();

  const cached = await get({ 'if-none-match': etag! });
  expect(cached.status).toBe(304);
  expect(cached.headers.get('cache-control')).toBe('no-store');
  expect(cached.headers.get('etag')).toBe(etag);
  expect(await cached.text()).toBe('');
  expect((await get({ 'if-none-match': `W/${etag!}` })).status).toBe(304);
  expect((await get({ 'if-none-match': '*' })).status).toBe(304);
  const other = await get({ 'if-none-match': '"other"' });
  expect(other.status).toBe(200);
  expect(await other.text()).toBe(body);

  // Auth still decides first: a refused caller never learns whether its tag matched.
  viewer.mockResolvedValue('nobody');
  expect((await get({ 'if-none-match': etag! })).status).toBe(401);

  viewer.mockResolvedValue('owner');
  await db.insert(schema.emails).values(email('etag-email-2'));
  const changed = await get({ 'if-none-match': etag! });
  expect(changed.status).toBe(200);
  expect(changed.headers.get('etag')).not.toBe(etag);
  expect((await changed.json()).total).toBe(2);
});

describe('the accent colour', () => {
  const pushAccent = (accent: unknown, updatedAt: unknown = Date.now()) => send(undefined, { kind: 'accent', accent, updatedAt });
  const pull = async () => syncPull.parse(await (await send()).json());
  const stored = () => db.select({ accent: schema.appSettings.accent, at: schema.appSettings.accentUpdatedAt }).from(schema.appSettings);
  // What an extension from before accents parses a pull with: the same schema without the field.
  const legacyPull = syncPull.omit({ accent: true });

  beforeEach(async () => {
    viewer.mockResolvedValue('owner');
    await db.update(schema.appSettings).set({ accent: null, accentUpdatedAt: null });
  });

  it('is null in a pull until the owner picks one, so every reader shows teal', async () => {
    expect((await pull()).accent).toBeNull();
    expect(await readAccent(db)).toBeNull();
  });

  it('migrates the settings row an install already has to “never chosen”, which every reader shows as teal', async () => {
    await pushAccent('rose', 1_000);
    // Back to the table as it was before this column, holding the row an existing install has.
    await memory.exec('ALTER TABLE app_settings DROP CONSTRAINT app_settings_accent, DROP COLUMN accent, DROP COLUMN accent_updated_at');
    const [{ syncEpoch }] = await db.select({ syncEpoch: schema.appSettings.syncEpoch }).from(schema.appSettings);
    await memory.exec(readFileSync('drizzle/0024_accent_sync.sql', 'utf8'));

    expect(await stored()).toEqual([{ accent: null, at: null }]);
    expect((await db.select({ syncEpoch: schema.appSettings.syncEpoch }).from(schema.appSettings))[0].syncEpoch).toBe(syncEpoch);
    expect((await pull()).accent).toBeNull();
  });

  it('goes from the extension to the web app, and from the web app to the extension', async () => {
    const response = await pushAccent('rose', 1_700_000_000_000);
    expect(response.status).toBe(200);
    const answer = await response.json();
    expect(answer).toEqual({ value: 'rose', at: 1_700_000_000_000 });
    expect(Object.keys(answer).sort()).toEqual(SYNC_ACCENT_KEYS);
    expect(await readAccent(db)).toEqual({ value: 'rose', at: 1_700_000_000_000 });

    expect(await saveAccentAction('orchid')).toBe(true);
    const pulled = await pull();
    expect(pulled.accent).toMatchObject({ value: 'orchid' });
    expect(pulled.accent!.at).toBeGreaterThan(1_700_000_000_000);
    expect(Object.keys(pulled.accent!).sort()).toEqual(SYNC_ACCENT_KEYS);
    expect(Object.keys({ kind: 'accent', accent: 'rose', updatedAt: 1 }).sort()).toEqual(SYNC_ACCENT_MUTATION_KEYS);
  });

  it('keeps the later choice, whichever side made it and in whatever order they arrive', async () => {
    await pushAccent('indigo', 2_000);
    // An older choice arriving late is answered with the one that beat it, and changes nothing.
    expect(await (await pushAccent('yellow', 1_000)).json()).toEqual({ value: 'indigo', at: 2_000 });
    expect(await (await pushAccent('yellow', 2_000)).json()).toEqual({ value: 'indigo', at: 2_000 });
    expect(await readAccent(db)).toEqual({ value: 'indigo', at: 2_000 });
    expect(await (await pushAccent('yellow', 3_000)).json()).toEqual({ value: 'yellow', at: 3_000 });

    // The web app's pick is stamped now, so a push dated before it loses.
    expect(await saveAccentAction('teal')).toBe(true);
    const picked = (await readAccent(db))!;
    expect(picked.value).toBe('teal');
    expect(await (await pushAccent('rose', picked.at - 1)).json()).toEqual(picked);
    expect(await readAccent(db)).toEqual(picked);
  });

  it('refuses a value that is not one of the five themes on every write path, and stores nothing', async () => {
    await pushAccent('rose', 1_000);
    const before = await stored();
    for (const bad of ['mauve', 'Teal', 'teal ', '', '<script>', null, 5, ['rose'], { id: 'rose' }]) {
      expect((await pushAccent(bad, 5_000)).status, JSON.stringify(bad)).toBe(400);
      expect(await saveAccentAction(bad), JSON.stringify(bad)).toBe(false);
    }
    expect((await send(undefined, { kind: 'accent', updatedAt: 5_000 })).status).toBe(400);
    for (const badTime of [-1, 1.5, '5000', null, 9e15]) expect((await pushAccent('teal', badTime)).status, String(badTime)).toBe(400);
    expect((await send(undefined, { kind: 'accent', accent: 'teal' })).status).toBe(400);
    expect(await stored()).toEqual(before);
    // The database refuses it as well, whatever code reaches it.
    await expect(db.update(schema.appSettings).set({ accent: 'mauve' as never, accentUpdatedAt: new Date() })).rejects.toThrow();
    await expect(db.update(schema.appSettings).set({ accent: 'rose', accentUpdatedAt: null })).rejects.toThrow();
    await expect(db.update(schema.appSettings).set({ accent: null, accentUpdatedAt: new Date() })).rejects.toThrow();
  });

  it('accepts exactly the themes the apps list', async () => {
    for (const [index, { id }] of ACCENTS.entries()) {
      expect(await (await pushAccent(id, 10_000 + index)).json()).toEqual({ value: id, at: 10_000 + index });
    }
  });

  it('needs the owner or a device token, and not an MCP token, to write it', async () => {
    viewer.mockResolvedValue('nobody');
    expect((await pushAccent('rose')).status).toBe(401);
    const mcp = `Bearer ${await createDeviceToken(db, 'Agent for accent', 'mcp')}`;
    expect((await send(mcp, { kind: 'accent', accent: 'rose', updatedAt: Date.now() })).status).toBe(401);
    expect(await readAccent(db)).toBeNull();
    await expect(saveAccentAction('rose')).resolves.toBe(true);
  });

  it('counts a time in the future as now, so a device with a wrong clock can’t lock the choice', async () => {
    const before = Date.now();
    const answer = await (await pushAccent('rose', 8_000_000_000_000_000)).json();
    expect(answer.value).toBe('rose');
    expect(answer.at).toBeGreaterThanOrEqual(before);
    expect(answer.at).toBeLessThanOrEqual(Date.now());
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await saveAccentAction('indigo')).toBe(true);
    expect((await readAccent(db))!.value).toBe('indigo');
  });

  it('leaves it alone for a push from an older extension, which never sends it, and for every old mutation kind', async () => {
    await pushAccent('orchid', 4_000);
    const before = await stored();
    // Frozen: the queue an extension from before accents holds, and the shapes it sends.
    const queued = JSON.parse(readFileSync('../tests/fixtures/sync-mutations.json', 'utf8'));
    for (const mutation of queued) expect((await send(undefined, mutation)).status).toBe(200);
    expect(await stored()).toEqual(before);
    expect(await readAccent(db)).toEqual({ value: 'orchid', at: 4_000 });
  });

  it('is a field an older extension’s parser ignores, in a pull that is otherwise unchanged', async () => {
    await pushAccent('orchid', 4_000);
    const raw = await (await send()).json();
    expect(raw.accent).toEqual({ value: 'orchid', at: 4_000 });
    const old = legacyPull.parse(raw);
    expect(old).not.toHaveProperty('accent');
    expect(Object.keys(old).sort()).toEqual(SYNC_PULL_KEYS.filter((key) => key !== 'accent'));
  });

  it('tells open pages when the extension changed it, and not when the choice was refused', async () => {
    const { notify } = await import('@/lib/live');
    vi.mocked(notify).mockClear();
    await pushAccent('mauve', 9_000);
    await pushAccent('rose', 9_000);
    await pushAccent('yellow', 8_000);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  });
});

it('stores a pushed job without the characters the database refuses', async () => {
  viewer.mockResolvedValue('nobody');
  const auth = `Bearer ${await createDeviceToken(db, 'Push browser')}`;
  const job = {
    id: 'nul-job', company: 'Nul\0werk', title: 'Dev\0eloper', location: 'Ber\0lin', url: '', urlKey: '\0', source: 'man\0ual',
    status: 'saved', createdAt: 1, updatedAt: 1, notes: 'line\0\nnext', history: [],
    companyMeta: { industry: 'Soft\0ware' }, requirements: ['Type\0Script'],
  };
  expect((await send(auth, { kind: 'upsert', job })).status).toBe(200);
  const [stored] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, 'nul-job'));
  expect(stored).toMatchObject({
    company: 'Nulwerk', title: 'Developer', location: 'Berlin', source: 'manual', notes: 'line\nnext',
    companyMeta: { industry: 'Software' }, requirements: ['TypeScript'],
  });
  expect((await send(auth, { kind: 'delete', id: 'nul\0-job', updatedAt: 2 })).status).toBe(200);
});

it('shortens long company and title to the shared schema limits instead of failing the whole feed', async () => {
  viewer.mockResolvedValue('owner');
  await db.delete(schema.emails);
  const now = new Date('2026-12-12T10:00:00Z');
  const company = 'C'.repeat(250);
  const title = 'T'.repeat(350);
  await db.insert(schema.jobs).values({
    id: 'notify-long', company, title, location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
    createdAt: now, updatedAt: now,
  });
  await db.insert(schema.emails).values([
    {
      id: 'long-reply', from: 'HR <hr@secret.test>', subject: 'Secret subject', excerpt: 'private excerpt',
      receivedAt: now, kind: 'rejected', phrase: '', state: 'pending', jobId: 'notify-long',
    },
    {
      id: 'long-found', from: 'jobs@found.test', subject: 'Found subject', excerpt: 'found excerpt',
      receivedAt: new Date('2026-12-12T09:00:00Z'), kind: 'interview', phrase: '', state: 'found',
      jobId: null, company: 'F'.repeat(240), role: 'R'.repeat(360),
    },
  ]);

  const response = await notificationsGET(new Request('https://jobs.example.com/api/notifications'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.total).toBe(2);
  const reply = body.events.find((event: { jobId?: string }) => event.jobId === 'notify-long');
  expect(reply.company).toBe('C'.repeat(200));
  expect(reply.title).toBe('T'.repeat(300));
  const found = body.events.find((event: { type: string }) => event.type === 'found');
  expect(found.company).toBe('F'.repeat(200));
  expect(found.title).toBe('R'.repeat(300));
});

it.each([
  ['sync', GET, api],
  ['notifications', notificationsGET, 'https://jobs.example.com/api/notifications'],
] as const)('limits bad tokens from one address on %s without shutting out a good one there', async (_, get, url) => {
  viewer.mockResolvedValue('nobody');
  const plain = await createDeviceToken(db, 'Good browser');
  const from = (token: string, ip = '198.51.100.9') =>
    get(new Request(url, { headers: { authorization: `Bearer ${token}`, 'cf-connecting-ip': ip } }));
  const bad = 'x'.repeat(43);
  for (let attempt = 0; attempt < 30; attempt++) expect((await from(bad)).status).toBe(401);
  expect((await from(bad)).status).toBe(429);
  expect((await from(bad, '198.51.100.10')).status).toBe(401);
  expect((await from(plain)).status).toBe(200);
  await db.delete(schema.deviceTokens);
});
