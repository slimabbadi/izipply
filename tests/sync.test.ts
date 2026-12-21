import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { syncAccent, syncAccentMutation, syncApplication, syncChange, syncCompanyMeta, syncCursor, syncMutation, syncPull } from '../src/lib/sync-protocol';
import type { SyncApplication, SyncMutation } from '../src/lib/sync-protocol';
import type { Application } from '../src/lib/types';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import {
  SYNC_ACCENT_KEYS, SYNC_ACCENT_MUTATION_KEYS, SYNC_CHANGE_KEYS, SYNC_COMPANY_META_KEYS, SYNC_HISTORY_KEYS, SYNC_JOB_KEYS, SYNC_MUTATION_KEYS, SYNC_PULL_KEYS,
} from '../src/lib/sync-contract';

const { storage, writes, read, alarm, fetchServer, background } = vi.hoisted(() => {
  const storage = new Map<string, unknown>();
  return {
    storage,
    writes: [] as Record<string, unknown>[],
    read: vi.fn(async (keys: string | string[] | null) => (keys === null
      ? structuredClone(Object.fromEntries(storage))
      : Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, structuredClone(storage.get(key))])))),
    alarm: vi.fn(),
    fetchServer: vi.fn(),
    background: {} as Record<string, (message: Record<string, unknown>) => Promise<unknown>>,
  };
});
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: {
      get: read,
      set: async (items: Record<string, unknown>) => {
        writes.push(structuredClone(items));
        for (const [key, value] of Object.entries(items)) storage.set(key, structuredClone(value));
      },
      remove: async (keys: string | string[]) => {
        for (const key of Array.isArray(keys) ? keys : [keys]) storage.delete(key);
      },
    } },
    alarms: { create: alarm },
    runtime: {
      sendMessage: async (message: Record<string, unknown>) => background[String(message.type)]!(structuredClone(message)),
    },
  },
}));

const server = 'https://jobs.example.com';
const token = 'x'.repeat(43);
const originalEpoch = 'c0c0259c-cffe-412b-8a35-582c21a7b037';
const restoredEpoch = 'e56a529b-eebc-461d-9e12-3323fe1bdbb3';
const job = { company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '' };
let now: number;

beforeEach(() => {
  storage.clear();
  writes.length = 0;
  read.mockClear();
  alarm.mockReset();
  fetchServer.mockReset();
  now = 100_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('fetch', fetchServer);
  vi.resetModules();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps working locally with sync off', async () => {
  const { editLocalApplication, getSyncStatus, kickSync } = await import('../src/lib/sync-client');
  const saved = await editLocalApplication({ kind: 'record', job, status: 'saved' });
  await kickSync();
  expect(saved).toMatchObject({ status: 'saved' });
  expect(await getSyncStatus()).toMatchObject({ enabled: false, pending: 0 });
  expect(fetchServer).not.toHaveBeenCalled();
});

it('sends and keeps the posting text the owner pasted', async () => {
  const engine = await import('../src/lib/sync-client');
  const pushed: SyncMutation[] = [];
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method === 'POST') {
      const sent: SyncMutation = JSON.parse(String(init.body));
      pushed.push(sent);
      if (sent.kind === 'upsert') return Response.json({ kind: 'upsert', job: { ...sent.job, id: 'server-job' } });
      return Response.json(sent);
    }
    return Response.json({ changes: [], cursor: 1, more: false, epoch: originalEpoch });
  });
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { postingText: 'Senior Engineer\n\nPaste.' } });
  await engine.kickSync();

  expect(pushed.at(-1)).toMatchObject({ kind: 'upsert', job: { postingText: 'Senior Engineer\n\nPaste.' } });
  expect(storage.get('applications')).toEqual([
    expect.objectContaining({ id: 'server-job', postingText: 'Senior Engineer\n\nPaste.' }),
  ]);
});

/** A server from before posting text existed: it drops the field from everything it answers with. */
function olderServer(id: (sent: string) => string, pulled: object[] = []) {
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method === 'POST') {
      const sent: SyncMutation = JSON.parse(String(init.body));
      if (sent.kind !== 'upsert') return Response.json(sent);
      const { postingText: _, ...known } = sent.job;
      return Response.json({ kind: 'upsert', job: { ...known, id: id(known.id) } });
    }
    return Response.json({ changes: pulled.splice(0), cursor: 1, more: false, epoch: originalEpoch });
  });
}

const local: Application = {
  ...job, id: 'local-job', status: 'saved', notes: '', createdAt: 1, updatedAt: 1, history: [{ status: 'saved', at: 1 }],
  postingText: 'Pasted before the server knew the field',
};

it.each([
  ['the same id', 'local-job'],
  ['a remapped id', 'server-job'],
])('keeps posting text when an older server acknowledges a push under %s', async (_, serverId) => {
  const engine = await import('../src/lib/sync-client');
  storage.set('applications', [local]);
  olderServer(() => serverId);

  await engine.configureSync(server, token);
  await engine.kickSync();

  expect(storage.get('applications')).toEqual([expect.objectContaining({ id: serverId, postingText: local.postingText })]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('keeps posting text when the new id already names a job in this browser', async () => {
  const engine = await import('../src/lib/sync-client');
  const { postingText: _, ...twin } = { ...local, id: 'server-job', updatedAt: 2 };
  storage.set('applications', [local, twin]);
  olderServer(() => 'server-job');

  await engine.configureSync(server, token);
  await engine.kickSync();

  expect(storage.get('applications')).toEqual([expect.objectContaining({ id: 'server-job', postingText: local.postingText })]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('keeps posting text through an older server’s pull, and still takes an explicit clear', async () => {
  const engine = await import('../src/lib/sync-client');
  const { postingText: _, ...older } = local;
  const pulled: object[] = [];
  storage.set('applications', [local]);
  olderServer((id) => id, pulled);
  await engine.configureSync(server, token);
  await engine.kickSync();

  pulled.push({ kind: 'upsert', job: { ...older, company: 'Renamed on the server', updatedAt: 2 } });
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([
    expect.objectContaining({ company: 'Renamed on the server', postingText: local.postingText }),
  ]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });

  pulled.push({ kind: 'upsert', job: { ...older, postingText: '', updatedAt: 3 } });
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([expect.objectContaining({ postingText: '' })]);
});

it('lets the owner clear posting text while the server is still older', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('applications', [local]);
  olderServer((id) => id);
  await engine.configureSync(server, token);
  await engine.kickSync();

  await engine.editLocalApplication({ kind: 'update', id: local.id, patch: { postingText: '' } });
  await engine.kickSync();

  expect(storage.get('applications')).toEqual([expect.objectContaining({ postingText: '' })]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('records a successful idle poll without reading the local application list', async () => {
  const engine = await import('../src/lib/sync-client');
  fetchServer.mockImplementation(async (url: URL) => Response.json({
    changes: [], cursor: Number(url.searchParams.get('cursor')), more: false, epoch: originalEpoch,
  }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  read.mockClear();
  fetchServer.mockClear();
  now += 300_000;

  await engine.kickSync();

  expect(fetchServer).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalledWith('applications');
  expect(await engine.getSyncStatus()).toMatchObject({ lastSync: now, pending: 0 });
});

it('persists offline saves, statuses and deletes across worker restarts and retries with backoff', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  let engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  if (!saved) throw new Error('Expected the offline job to be saved');
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'applied' } });
  await engine.editLocalApplication({ kind: 'delete', id: saved.id });
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 3, error: expect.stringContaining('Couldn’t reach') });
  expect(alarm).toHaveBeenLastCalledWith('job-sync-retry', { when: now + 30_000 });
  expect(storage.get('applications')).toEqual([]);

  vi.resetModules();
  engine = await import('../src/lib/sync-client');
  now += 20_000;
  await engine.kickSync();
  expect(fetchServer).toHaveBeenCalledTimes(1);

  now += 10_000;
  await engine.kickSync();
  expect(alarm).toHaveBeenLastCalledWith('job-sync-retry', { when: now + 60_000 });
  now += 60_000;
  const pushed: SyncMutation[] = [];
  const canonical = { ...saved, id: 'server-job' };
  const remote: Application = { ...saved, company: 'Other', id: 'different-job', status: 'offer' };
  fetchServer.mockImplementation(async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(server);
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${token}` });
    if (init.method === 'POST') {
      const sent: SyncMutation = JSON.parse(String(init.body));
      pushed.push(sent);
      if (sent.kind === 'delete') return Response.json({ kind: 'delete', id: canonical.id });
      return Response.json({ kind: 'upsert', job: canonical });
    }
    return Response.json({ changes: [{ kind: 'upsert', job: remote }], cursor: 9, more: false });
  });
  await engine.kickSync();
  expect(pushed).toMatchObject([
    { kind: 'upsert', job: { id: saved.id, status: 'saved' } },
    { kind: 'upsert', job: { id: canonical.id, status: 'applied' } },
    { kind: 'delete', id: canonical.id },
  ]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, lastSync: now, error: undefined });
  expect(storage.get('applications')).toEqual([remote]);

  fetchServer.mockClear();
  await engine.kickSync();
  expect(fetchServer.mock.calls[0]?.[0].searchParams.get('cursor')).toBe('9');
});

it('skips a change the server refuses instead of blocking the changes after it', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const bad = await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'Bad' }, status: 'saved' });
  const good = await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'Good' }, status: 'saved' });
  if (!bad || !good) throw new Error('Expected both jobs to be saved');

  now += 60_000;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 1, more: false });
    const sent: SyncMutation = JSON.parse(String(init.body));
    if (sent.kind === 'upsert' && sent.job.company === 'Bad') return new Response(null, { status: 400 });
    return Response.json(sent);
  });
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: expect.stringContaining('skipped') });
  expect(alarm).not.toHaveBeenCalledWith('job-sync-retry', { when: now + 30_000 });
});

it('treats a 404 on a pull as a server problem, not a skipped change', async () => {
  fetchServer.mockResolvedValue(new Response(null, { status: 404 }));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ error: expect.stringContaining('couldn’t sync') });
});

it('keeps the cursor for the same epoch after reconfiguring sync', async () => {
  const { configureSync, editLocalApplication, kickSync, pauseSync } = await import('../src/lib/sync-client');
  await editLocalApplication({ kind: 'record', job, status: 'saved' });
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({ changes: [], cursor: 9, more: false, epoch: originalEpoch }));
  await configureSync(server, token);
  await kickSync();
  expect(fetchServer.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);

  await pauseSync();
  fetchServer.mockClear();
  await configureSync(server, token);
  await kickSync();
  expect(fetchServer).toHaveBeenCalled();
  for (const [url, init] of fetchServer.mock.calls) {
    expect(init.method).toBe('GET');
    expect(url.searchParams.get('cursor')).toBe('9');
  }
  expect(storage.get('syncState')).toMatchObject({ cursor: 9, epoch: originalEpoch, queue: [] });
});

it('persists the reset cursor and requeues acknowledged local jobs when the server epoch changes', async () => {
  let engine = await import('../src/lib/sync-client');
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied' });
  if (!saved) throw new Error('Expected the local job to be saved');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({ changes: [], cursor: 9, more: false, epoch: originalEpoch }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0 });

  fetchServer.mockClear();
  fetchServer.mockImplementation(async (url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? new Response(null, { status: 503 })
      : Response.json({ changes: [], cursor: Number(url.searchParams.get('cursor')), more: false, epoch: restoredEpoch }));
  await engine.kickSync();
  expect(fetchServer.mock.calls[0]?.[0].searchParams.get('cursor')).toBe('9');
  expect(storage.get('syncState')).toMatchObject({
    cursor: 0, epoch: restoredEpoch, queue: [{ kind: 'upsert', job: saved }],
  });

  vi.resetModules();
  engine = await import('../src/lib/sync-client');
  now += 30_000;
  const recovered = { ...saved, id: 'restored-server-job', company: 'Other' };
  fetchServer.mockClear();
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({
        changes: [{ kind: 'upsert', job: recovered }], cursor: 2, more: false, epoch: restoredEpoch,
      }));
  await engine.kickSync();
  const pulls = fetchServer.mock.calls.filter(([, init]) => init.method === 'GET');
  const pushes = fetchServer.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(pulls.map(([url]) => url.searchParams.get('cursor'))).toEqual(['0', '0']);
  expect(pushes.map(([, init]) => JSON.parse(init.body))).toEqual([{ kind: 'upsert', job: saved }]);
  expect(storage.get('applications')).toEqual([saved, recovered]);
  expect(storage.get('syncState')).toMatchObject({ cursor: 2, epoch: restoredEpoch, queue: [] });
});

it('detects a restore before pushing pending changes and keeps those changes behind the replay', async () => {
  const engine = await import('../src/lib/sync-client');
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  const removed = await engine.editLocalApplication({ kind: 'record', job: { ...job, title: 'Engineer' }, status: 'saved' });
  if (!saved || !removed) throw new Error('Expected both local jobs to be saved');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({ changes: [], cursor: 9, more: false, epoch: originalEpoch }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  await engine.pauseSync();
  await engine.editLocalApplication({ kind: 'delete', id: removed.id });

  fetchServer.mockClear();
  fetchServer.mockImplementation(async (url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({ changes: [], cursor: Number(url.searchParams.get('cursor')), more: false, epoch: restoredEpoch }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(fetchServer.mock.calls[0]?.[1].method).toBe('GET');
  const pushes = fetchServer.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(pushes.map(([, init]) => JSON.parse(init.body))).toMatchObject([
    { kind: 'upsert', job: { id: saved.id } },
    { kind: 'delete', id: removed.id },
  ]);
  expect(storage.get('applications')).toEqual([saved]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0 });
});

it('builds server links only from the stored address, and only while sync is on', async () => {
  const engine = await import('../src/lib/sync-client');
  fetchServer.mockRejectedValue(new Error('offline'));
  expect(engine.serverLink(await engine.getSyncStatus(), '/board')).toBeUndefined();

  await engine.configureSync(`${server}/`, token);
  const status = await engine.getSyncStatus();
  expect(engine.serverLink(status, '/board')).toBe(`${server}/board`);
  expect(engine.serverLink(status, '/')).toBe(`${server}/`);
  expect(engine.serverLink({ ...status, url: 'https://evil.example.net/path?x=1' }, '/board')).toBeUndefined();
  expect(engine.serverLink({ ...status, url: 'http://jobs.example.com' }, '/board')).toBeUndefined();
  expect(engine.serverLink({ ...status, enabled: false }, '/board')).toBeUndefined();

  await engine.pauseSync();
  expect(engine.serverLink(await engine.getSyncStatus(), '/board')).toBeUndefined();
});

it('links a job on the server only once its id is the server’s', async () => {
  const engine = await import('../src/lib/sync-client');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json({ kind: 'upsert', job: { ...JSON.parse(String(init.body)).job, id: 'server job/1' } })
      : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  expect(engine.serverJobLink(await engine.getSyncStatus(), saved.id)).toBeUndefined();

  await engine.kickSync();
  const [synced] = storage.get('applications') as Application[];
  if (!synced) throw new Error('Expected the synced job');
  expect(synced.id).toBe('server job/1');
  expect(engine.serverJobLink(await engine.getSyncStatus(), synced.id)).toBe(`${server}/jobs/server%20job%2F1`);
});

it('reports an unreachable server from the stored error, and clears it after a good sync', async () => {
  const engine = await import('../src/lib/sync-client');
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(engine.isUnreachable(await engine.getSyncStatus())).toBe(true);

  fetchServer.mockResolvedValue(Response.json({ changes: [], cursor: 1, more: false }));
  now += 60_000;
  await engine.kickSync();
  expect(engine.isUnreachable(await engine.getSyncStatus())).toBe(false);

  fetchServer.mockResolvedValue(new Response('no', { status: 401 }));
  await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ error: expect.stringContaining('rejected') });
  expect(engine.isUnreachable(await engine.getSyncStatus())).toBe(false);
});

it('reports a server behind a proxy that is down as unreachable and pushes the queued change once it is back', async () => {
  const engine = await import('../src/lib/sync-client');
  // Cloudflare's reply while the tunnel to a restarting Pi is down.
  fetchServer.mockImplementation(async () => new Response('<html>Error 1033</html>', { status: 530 }));
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied' });
  await engine.kickSync();
  const down = await engine.getSyncStatus();
  expect(down).toMatchObject({ pending: 1, error: expect.stringContaining('isn’t responding') });
  expect(engine.isUnreachable(down)).toBe(true);
  expect(alarm).toHaveBeenLastCalledWith('job-sync-retry', { when: now + 30_000 });

  now += 30_000;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST'
      ? Response.json(JSON.parse(String(init.body)))
      : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.kickSync();
  const pushes = fetchServer.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(pushes.map(([, init]) => JSON.parse(init.body))).toEqual([{ kind: 'upsert', job: saved }]);
  const back = await engine.getSyncStatus();
  expect(back).toMatchObject({ pending: 0, error: undefined });
  expect(engine.isUnreachable(back)).toBe(false);
});

describe('protocol validation', () => {
  const job = {
    id: 'a', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '', status: 'saved',
    createdAt: 1, updatedAt: 1, notes: '', history: [],
  };

  it('counts string limits in code points, not UTF-16 units, and strips unknown keys', () => {
    const atLimit = syncApplication.safeParse({ ...job, company: '😀'.repeat(200), extra: 'gone' });
    expect(atLimit.success).toBe(true);
    if (!atLimit.success) return;
    expect(atLimit.data.company).toBe('😀'.repeat(200));
    expect(atLimit.data).not.toHaveProperty('extra');
    expect(syncApplication.safeParse({ ...job, company: '😀'.repeat(201) }).success).toBe(false);
    const nested = syncApplication.safeParse({ ...job, companyMeta: { website: 'https://acme.example', extra: 'gone' } });
    expect(nested.success && nested.data.companyMeta).toEqual({ website: 'https://acme.example' });
  });

  it('keeps optional keys absent unless present, and accepts them with undefined', () => {
    const absent = syncApplication.parse(job);
    expect(absent).not.toHaveProperty('appliedAt');
    const present = syncApplication.parse({ ...job, appliedAt: undefined });
    expect(present).toHaveProperty('appliedAt', undefined);
  });

  it('rejects values outside the integer, enum and list limits', () => {
    expect(syncCursor.safeParse(0).success).toBe(true);
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1']) {
      expect(syncCursor.safeParse(value).success).toBe(false);
    }
    const upsert = (extra: object) => syncMutation.safeParse({ kind: 'upsert', job: { ...job, ...extra } });
    expect(upsert({ status: 'unknown' }).success).toBe(false);
    expect(upsert({ createdAt: 8_640_000_000_000_000 }).success).toBe(true);
    expect(upsert({ createdAt: 8_640_000_000_000_001 }).success).toBe(false);
    expect(upsert({ appliedAt: -1 }).success).toBe(false);
    expect(upsert({ requirements: Array(40).fill('x') }).success).toBe(true);
    expect(upsert({ requirements: Array(41).fill('x') }).success).toBe(false);
    expect(upsert({ tasks: ['x'.repeat(500)] }).success).toBe(true);
    expect(upsert({ tasks: ['x'.repeat(501)] }).success).toBe(false);
    expect(syncMutation.safeParse({ kind: 'unknown' }).success).toBe(false);
    expect(syncMutation.safeParse(null).success).toBe(false);
  });

  it('accepts undated only as true on a history event and omits it when absent', () => {
    const history = (event: object) => syncApplication.safeParse({ ...job, history: [event] });
    for (const [event, ok] of [
      [{ status: 'rejected', at: 1, undated: true }, true],
      [{ status: 'applied', at: 1, undated: true }, true],
      [{ status: 'rejected', at: 1 }, true],
      [{ status: 'rejected', at: 1, undated: false }, false],
      [{ status: 'rejected', at: 1, undated: 'true' }, false],
      [{ status: 'rejected', at: 1, undated: 1 }, false],
      [{ status: 'rejected', at: 1, undated: null }, false],
    ] as const) {
      expect(history(event).success, JSON.stringify(event)).toBe(ok);
    }
    const absent = history({ status: 'rejected', at: 1 });
    expect(absent.success && absent.data.history[0]).toEqual({ status: 'rejected', at: 1 });
    expect(absent.success && absent.data.history[0]).not.toHaveProperty('undated');
    const present = history({ status: 'rejected', at: 1, undated: true });
    expect(present.success && present.data.history[0]).toEqual({ status: 'rejected', at: 1, undated: true });
  });

  it('accepts only RFC 9562 UUIDs for the epoch, including nil and max', () => {
    const pull = (epoch: unknown) => syncPull.safeParse({ changes: [], cursor: 0, more: false, epoch }).success;
    expect(pull('c0c0259c-cffe-412b-8a35-582c21a7b037')).toBe(true);
    expect(pull('C0C0259C-CFFE-412B-8A35-582C21A7B037')).toBe(true);
    expect(pull('00000000-0000-0000-0000-000000000000')).toBe(true);
    expect(pull('ffffffff-ffff-ffff-ffff-ffffffffffff')).toBe(true);
    for (const bad of [
      'c0c0259c-cffe-912b-8a35-582c21a7b037',
      'c0c0259c-cffe-412b-0a35-582c21a7b037',
      'c0c0259c-cffe-412b-8a35-582c21a7b03',
      'not-a-uuid',
      1,
      null,
    ]) expect(pull(bad)).toBe(false);
    expect(syncPull.safeParse({ changes: [], cursor: 0, more: false }).success).toBe(true);
    expect(syncPull.safeParse({ changes: [], cursor: 0, more: false, accent: null }).success).toBe(true);
    expect(syncPull.safeParse({ changes: [], cursor: 0, more: false, accent: { value: 'rose', at: 1 } }).success).toBe(true);
    expect(syncPull.safeParse({ changes: [], cursor: 0, more: false, accent: { value: 'rose', at: -1 } }).success).toBe(false);
  });
});

const keysOf = (value: object) => Object.keys(value).sort();
const variants = (union: { def: { options: readonly { shape: object }[] } }) =>
  Object.fromEntries(union.def.options.map((option) => {
    const { kind, ...rest } = option.shape as { kind: { def: { values: string[] } } };
    return [kind.def.values[0], keysOf({ kind, ...rest })];
  }));

it('pins the keys the sync protocol sends and accepts, so a new field needs PRODUCT.md and src/lib/sync-contract.ts', () => {
  expect(keysOf(syncApplication.shape)).toEqual(SYNC_JOB_KEYS);
  expect(keysOf(syncApplication.shape.history.def.element.shape)).toEqual(SYNC_HISTORY_KEYS);
  expect(variants(syncMutation)).toEqual(SYNC_MUTATION_KEYS);
  expect(variants(syncChange)).toEqual(SYNC_CHANGE_KEYS);
  expect(keysOf(syncPull.shape)).toEqual(SYNC_PULL_KEYS);
  expect(keysOf(syncCompanyMeta.shape)).toEqual(SYNC_COMPANY_META_KEYS);
  expect(keysOf(syncAccent.shape)).toEqual(SYNC_ACCENT_KEYS);
  expect(keysOf(syncAccentMutation.shape)).toEqual(SYNC_ACCENT_MUTATION_KEYS);
});

it('sends only the pinned keys over the wire, for a saved job, a status change and a delete', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({
    kind: 'record', job: { ...job, url: 'https://example.com/job', urlKey: 'example.com/job' }, status: 'saved',
  });
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.editLocalApplication({
    kind: 'update', id: saved.id, patch: { status: 'applied', notes: 'Spoke to Sam', postingText: 'Pasted posting' },
  });
  await engine.editLocalApplication({ kind: 'delete', id: saved.id });

  now += 60_000;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST' ? Response.json(JSON.parse(String(init.body))) : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.kickSync();

  const bodies: Record<string, any>[] = fetchServer.mock.calls
    .filter(([, init]) => init.method === 'POST')
    .map(([, init]) => JSON.parse(String(init.body)));
  expect(bodies.map((body) => body.kind)).toEqual(['upsert', 'upsert', 'delete']);
  for (const body of bodies) {
    expect(keysOf(body)).toEqual(SYNC_MUTATION_KEYS[body.kind as keyof typeof SYNC_MUTATION_KEYS]);
    if (!body.job) continue;
    // JSON drops an undefined value: a job never applied has no appliedAt, one never pasted into no postingText, and
    // one recorded without posting details none of those.
    const optional = ['appliedAt', 'postingText', 'companyMeta', 'requirements', 'tasks', 'undid'];
    expect(keysOf(body.job)).toEqual(SYNC_JOB_KEYS.filter((key) => !optional.includes(key) || key in body.job));
    for (const event of body.job.history) {
      expect(keysOf(event)).toEqual(SYNC_HISTORY_KEYS.filter((key) => key !== 'undated' || key in event));
    }
  }
  expect(bodies[1]!.job.postingText).toBe('Pasted posting');
});

it('keeps an undated response event from a pull through a local edit and sends it back unchanged', async () => {
  const engine = await import('../src/lib/sync-client');
  const pulled: Application = {
    id: 'server-job', ...job, status: 'rejected', appliedAt: 1_000, createdAt: 1_000, updatedAt: 5_000, notes: '',
    history: [
      { status: 'applied', at: 1_000 },
      { status: 'rejected', at: 5_000, undated: true },
    ],
  };
  const pushed: SyncMutation[] = [];
  let pulls = 0;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method === 'POST') {
      const sent: SyncMutation = JSON.parse(String(init.body));
      pushed.push(sent);
      return Response.json(sent);
    }
    return Response.json({ changes: pulls++ ? [] : [{ kind: 'upsert', job: pulled }], cursor: 1, more: false });
  });
  await engine.configureSync(server, token);
  await engine.kickSync();

  const stored = storage.get('applications') as Application[];
  expect(stored).toEqual([pulled]);
  expect(stored[0]!.history[0]).not.toHaveProperty('undated');
  expect(stored[0]!.history[1]).toEqual({ status: 'rejected', at: 5_000, undated: true });

  await engine.editLocalApplication({ kind: 'update', id: pulled.id, patch: { notes: 'Kept' } });
  await engine.kickSync();
  expect(pushed).toHaveLength(1);
  const sent = pushed[0]!;
  if (sent.kind !== 'upsert') throw new Error('Expected an upsert');
  expect(sent.job.notes).toBe('Kept');
  expect(sent.job.history).toEqual([
    { status: 'applied', at: 1_000 },
    { status: 'rejected', at: 5_000, undated: true },
  ]);
  expect(sent.job.history[0]).not.toHaveProperty('undated');
});

it('strips undated from a pulled event outside the allowed response statuses', async () => {
  const engine = await import('../src/lib/sync-client');
  const pulled: Application = {
    id: 'server-job', ...job, status: 'applied', appliedAt: 1_000, createdAt: 1_000, updatedAt: 5_000, notes: '',
    history: [{ status: 'applied', at: 1_000, undated: true }],
  };
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method === 'POST') return Response.json(JSON.parse(String(init.body)));
    return Response.json({ changes: [{ kind: 'upsert', job: pulled }], cursor: 1, more: false });
  });
  await engine.configureSync(server, token);
  await engine.kickSync();
  const [stored] = storage.get('applications') as Application[];
  expect(stored?.history).toEqual([{ status: 'applied', at: 1_000 }]);
  expect(stored?.history[0]).not.toHaveProperty('undated');
});

it('keeps scheduling and attempting automatic sync after many consecutive failures, with the backoff capped', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const delays: number[] = [];

  for (let failure = 1; failure <= 60; failure++) {
    const calls = fetchServer.mock.calls.length;
    alarm.mockClear();
    await engine.kickSync();
    expect(fetchServer.mock.calls.length, `attempt ${failure} reached the server`).toBeGreaterThan(calls);
    const [name, { when }] = alarm.mock.lastCall as [string, { when: number }];
    expect(name).toBe('job-sync-retry');
    delays.push(when - now);
    // The retry alarm fires: the periodic path calls kickSync again at the time it asked for.
    now = when;
  }

  expect(delays[0]).toBe(30_000);
  expect(delays[1]).toBe(60_000);
  expect(Math.max(...delays)).toBe(30 * 60_000);
  expect(delays.slice(-20).every((delay) => delay === 30 * 60_000)).toBe(true);

  // The periodic alarm firing early, before the backoff has passed, schedules the retry instead of hammering.
  await engine.kickSync();
  const retryAt = now + 30 * 60_000;
  const calls = fetchServer.mock.calls.length;
  now += 60_000;
  await engine.kickSync();
  expect(fetchServer.mock.calls.length).toBe(calls);
  expect(alarm).toHaveBeenLastCalledWith('job-sync-retry', { when: retryAt });

  // And once the server is back, the next run syncs and clears the failure state.
  now = retryAt;
  fetchServer.mockResolvedValue(Response.json({ changes: [], cursor: 1, more: false }));
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ lastSync: now, error: undefined });
  expect(storage.get('syncState')).toMatchObject({ failures: undefined, retryAt: undefined });
});

it('shows fixed copy for an unexpected failure and logs the raw error without the token', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const state = { url: server, token, generation: 'g1', cursor: 0, queue: [] };
    storage.set('syncState', state);
    read.mockResolvedValueOnce({ syncState: structuredClone(state) })
      .mockRejectedValueOnce(new Error(`storage broke for ${token}`));
    fetchServer.mockResolvedValue(Response.json({ changes: [], cursor: 1, more: false }));

    const engine = await import('../src/lib/sync-client');
    await engine.kickSync();

    const status = await engine.getSyncStatus();
    expect(status.error).toBe('Sync failed. izipply will try again.');
    expect(status.error).not.toContain('storage broke');
    const output = logged.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(output).toContain('storage broke');
    expect(output).not.toContain(token);
  } finally {
    logged.mockRestore();
  }
});

it('strips keys outside the protocol from a pushed job, whether stored or added by an edit', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.editLocalApplication({
    kind: 'update', id: saved.id, patch: { notes: 'kept', typedText: 'PATCH SECRET' } as Partial<Application>,
  });
  await engine.kickSync();
  const state = storage.get('syncState') as { queue: { job: object }[] };
  state.queue.push({ kind: 'upsert', job: { ...saved, typedText: 'STORED SECRET' } } as never);

  now += 60_000;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST' ? Response.json(JSON.parse(String(init.body))) : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.kickSync();

  const bodies = fetchServer.mock.calls.filter(([, init]) => init.method === 'POST').map(([, init]) => String(init.body));
  expect(bodies).toHaveLength(3);
  for (const body of bodies) expect(body).not.toMatch(/typedText|SECRET/);
  const [, edited] = bodies.map((body) => JSON.parse(body));
  expect(keysOf(edited.job)).toEqual(SYNC_JOB_KEYS.filter((key) => !['appliedAt', 'postingText', 'companyMeta', 'requirements', 'tasks', 'undid'].includes(key)));
  expect(edited.job.notes).toBe('kept');
});

it('skips a change the protocol rejects without sending it, and carries on with the next', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'Huge' }, status: 'saved' });
  const good = await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'Fine' }, status: 'saved' });
  await engine.kickSync();
  const state = storage.get('syncState') as { queue: { job: { notes: string } }[] };
  state.queue[0]!.job.notes = 'x'.repeat(20_001);

  now += 60_000;
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) =>
    init.method === 'POST' ? Response.json(JSON.parse(String(init.body))) : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.kickSync();

  const pushed = fetchServer.mock.calls.filter(([, init]) => init.method === 'POST').map(([, init]) => JSON.parse(String(init.body)));
  expect(pushed).toMatchObject([{ kind: 'upsert', job: { id: good?.id, company: 'Fine' } }]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: expect.stringContaining('skipped') });
});

/** Application keys that stay in the browser. Every other key must be in the sync protocol, and so in PRODUCT.md. */
const LOCAL_ONLY_KEYS = ['undoneAt'] as const satisfies readonly (keyof Application)[];

it('classifies every Application key as synced or local-only', () => {
  // Checked by tsc: a key added to Application or to the protocol alone makes `pnpm typecheck` fail until it is
  // either in both or listed in LOCAL_ONLY_KEYS with a reason.
  expectTypeOf<Exclude<keyof Application, (typeof LOCAL_ONLY_KEYS)[number]>>()
    .toEqualTypeOf<keyof SyncApplication>();
  for (const key of LOCAL_ONLY_KEYS) expect(SYNC_JOB_KEYS).not.toContain(key);
});

/** A server that answers pulls with `changes` and echoes every push. */
const online = (epoch: string | undefined, changes: unknown[] = []) => async (_url: URL, init: RequestInit) =>
  init.method === 'POST'
    ? Response.json(JSON.parse(String(init.body)))
    : Response.json({ changes, cursor: 2, more: false, epoch });
const posts = () => fetchServer.mock.calls.filter(([, init]) => init.method === 'POST').map(([, init]) => JSON.parse(String(init.body)));

// With an epoch the queue is preceded by a pull; an older server without one goes straight to the push.
it.each([originalEpoch, undefined])('keeps a rejected edit queued while offline, then keeps the text and names the job (epoch %s)', async (epoch) => {
  let engine = await import('../src/lib/sync-client');
  fetchServer.mockImplementation(online(epoch));
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.kickSync();

  fetchServer.mockRejectedValue(new Error('offline'));
  const notes = 'n'.repeat(20_001);
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { notes } });
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 1, error: expect.stringContaining('Couldn’t reach') });
  expect((storage.get('applications') as Application[])[0]?.notes).toBe(notes);

  // Reconnect after a restart: the server still holds the old copy, and offers it.
  vi.resetModules();
  engine = await import('../src/lib/sync-client');
  now += 60_000;
  fetchServer.mockClear();
  fetchServer.mockImplementation(online(epoch, [{ kind: 'upsert', job: saved }]));
  await engine.kickSync();
  expect(posts()).toEqual([]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: expect.stringContaining('Acme – Developer') });
  expect((storage.get('applications') as Application[])[0]?.notes).toBe(notes);

  // The notice outlives a failed pull, another restart and a good sync.
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.kickSync();
  vi.resetModules();
  engine = await import('../src/lib/sync-client');
  now += 60_000;
  fetchServer.mockImplementation(online(epoch, [{ kind: 'upsert', job: saved }]));
  await engine.kickSync();
  expect((await engine.getSyncStatus()).error).toContain('Acme – Developer');
  expect((storage.get('applications') as Application[])[0]?.notes).toBe(notes);

  // Later valid changes still sync, and don't clear another job's notice.
  fetchServer.mockClear();
  const other = await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'Other' }, status: 'saved' });
  await engine.kickSync();
  expect(posts()).toMatchObject([{ kind: 'upsert', job: { id: other?.id } }]);
  expect((await engine.getSyncStatus()).error).toContain('Acme – Developer');

  // Fixing the job sends it and clears the notice.
  fetchServer.mockClear();
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { notes: 'short' } });
  await engine.kickSync();
  expect(posts()).toMatchObject([{ kind: 'upsert', job: { id: saved.id, notes: 'short' } }]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('records the skip in the same write that drops the change, even when the next pull fails', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'c'.repeat(201) }, status: 'saved' });
  await engine.kickSync();

  now += 60_000;
  // One pull answers, so the change is refused; the pull after it fails.
  fetchServer.mockReset();
  fetchServer.mockResolvedValueOnce(Response.json({ changes: [], cursor: 1, more: false }));
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.kickSync();
  expect(storage.get('syncState')).toMatchObject({ queue: [], rejected: [{ name: 'c'.repeat(80) }] });

  now += 120_000;
  fetchServer.mockImplementation(online(undefined));
  await engine.kickSync();
  expect((await engine.getSyncStatus()).error).toContain('skipped');
});

it('clears the notice when the owner deletes the refused job', async () => {
  const engine = await import('../src/lib/sync-client');
  fetchServer.mockImplementation(online(undefined));
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job: { ...job, company: 'c'.repeat(201) }, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.kickSync();
  expect((await engine.getSyncStatus()).error).toContain('skipped');

  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 3, more: false });
    return Response.json({ kind: 'delete', id: JSON.parse(String(init.body)).id });
  });
  await engine.editLocalApplication({ kind: 'delete', id: saved.id });
  await engine.kickSync();
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('sends a queue stored by today’s install unchanged through the production loader and sender', async () => {
  // Frozen: never edit this file. A new protocol field must be optional, or ship with a migration of stored queues.
  const queued: SyncMutation[] = JSON.parse(readFileSync('tests/fixtures/sync-mutations.json', 'utf8'));
  expect(queued.map((mutation) => mutation.kind)).toEqual(['upsert', 'upsert', 'status', 'delete']);
  storage.set('syncState', { url: server, token, generation: 'stored', cursor: 0, queue: structuredClone(queued) });
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 1, more: false });
    const sent: SyncMutation = JSON.parse(String(init.body));
    if (sent.kind === 'upsert') return Response.json(sent);
    if (sent.kind === 'delete') return Response.json({ kind: 'delete', id: sent.id });
    const [first] = queued;
    if (first?.kind !== 'upsert') throw new Error('The fixture starts with an upsert');
    return Response.json({ kind: 'upsert', job: { ...first.job, status: sent.status } });
  });
  const engine = await import('../src/lib/sync-client');

  await engine.kickSync();

  expect(posts()).toEqual(queued);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('drops its copy when the server answers a stored queue for an erased job with a delete', async () => {
  // Frozen: never edit this file. The server answers every change to an erased job this way.
  const queued: SyncMutation[] = JSON.parse(readFileSync('tests/fixtures/sync-mutations.json', 'utf8'));
  const [first] = queued;
  if (first?.kind !== 'upsert') throw new Error('The fixture starts with an upsert');
  storage.set('applications', [first.job]);
  storage.set('syncState', { url: server, token, generation: 'stored', cursor: 0, queue: structuredClone(queued) });
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 1, more: false });
    const sent: SyncMutation = JSON.parse(String(init.body));
    return Response.json({ kind: 'delete', id: sent.kind === 'upsert' ? sent.job.id : sent.id });
  });
  const engine = await import('../src/lib/sync-client');

  await engine.kickSync();

  expect(storage.get('applications')).toEqual([]);
  expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
});

it('runs Sync now once, refusing a second run while the first is in flight', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', { url: server, token, generation: 'g1', cursor: 0, queue: [] });
  let release!: (response: Response) => void;
  let calls = 0;
  fetchServer.mockImplementation(() => {
    calls++;
    return new Promise<Response>((resolve) => { release = resolve; });
  });

  const first = engine.syncNow();
  await vi.waitFor(() => expect(calls).toBe(1));
  await expect(engine.syncNow()).resolves.toEqual({ ok: false, busy: true });
  expect(calls).toBe(1);

  release(Response.json({ changes: [], cursor: 4, more: false }));
  await expect(first).resolves.toMatchObject({ ok: true });
  expect(storage.get('syncState')).toMatchObject({ cursor: 4 });
});

it('keeps automatic sync trying after many failures, with the real cause and capped backoff', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], failures: engine.SYNC_RETRY_LIMIT + 4,
  });
  fetchServer.mockRejectedValue(new Error('offline'));

  await engine.kickSync();

  expect(fetchServer).toHaveBeenCalledTimes(1);
  const status = await engine.getSyncStatus();
  expect(status.error).toContain('Couldn’t reach');
  expect(status.error).not.toContain('stopped');
  expect(engine.isUnreachable(status)).toBe(true);
  // Ten failures in a row still schedule the capped 30-minute backoff.
  expect(alarm).toHaveBeenLastCalledWith('job-sync-retry', { when: now + 30 * 60_000 });
});

it('reports a successful Sync now even while a skipped-change notice is kept', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], rejected: [{ id: 'refused', name: 'Acme – Developer' }],
  });
  fetchServer.mockResolvedValue(Response.json({ changes: [], cursor: 1, more: false }));

  await expect(engine.syncNow()).resolves.toEqual({ ok: true });
  // The notice survives the run until that job's change gets through.
  expect(await engine.getSyncStatus()).toMatchObject({ error: expect.stringContaining('skipped') });
});

it.each([
  ['the backoff is still counting down', 60_000],
  ['the backoff has passed', -60_000],
])('sends nothing from Sync now at the retry limit while %s', async (_name, offset) => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], failures: engine.SYNC_RETRY_LIMIT,
    retryAt: now + offset, error: 'Couldn’t reach the server.',
  });

  await expect(engine.syncNow()).resolves.toEqual({
    ok: false,
    error: 'Sync has failed 5 times in a row. Automatic sync keeps retrying in the background; check your server.',
  });
  expect(fetchServer).not.toHaveBeenCalled();
});

it('reports the retry limit when a failed run reaches it', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], failures: engine.SYNC_RETRY_LIMIT - 1,
  });
  fetchServer.mockRejectedValue(new Error('offline'));

  const result = await engine.syncNow();

  expect(result).toMatchObject({ ok: false, error: expect.stringContaining('failed 5 times in a row') });
  expect(alarm).toHaveBeenCalled();
});

it('keeps a failed outcome when a local edit starts a follow-up waiting iteration', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', { url: server, token, generation: 'g1', cursor: 0, queue: [] });
  let reject!: (error: Error) => void;
  let calls = 0;
  fetchServer.mockImplementationOnce(() => {
    calls++;
    return new Promise<Response>((_resolve, fail) => { reject = fail; });
  });

  const pending = engine.syncNow();
  await vi.waitFor(() => expect(calls).toBe(1));
  await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  reject(new Error('offline'));

  await expect(pending).resolves.toMatchObject({ ok: false, error: expect.stringContaining('Couldn’t reach') });
  // The second iteration only saw the backoff the first failure created.
  expect(storage.get('syncState')).toMatchObject({ failures: 1 });
});

it('reports the backoff as waiting with the next try time, not a failure', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], failures: 2, retryAt: now + 60_000,
    error: 'Couldn’t reach the server. Check the address and your connection.',
  });

  await expect(engine.syncNow()).resolves.toEqual({ ok: false, waiting: true, retryAt: now + 60_000 });
  expect(fetchServer).not.toHaveBeenCalled();
  expect(alarm).toHaveBeenCalledWith('job-sync-retry', { when: now + 60_000 });
});

const details = { companyMeta: { industry: 'Logistics' }, requirements: ['Licence'], tasks: ['Deliver'] };

it('sends the details read when a job is recorded, and a later page only fills the ones it never had', async () => {
  fetchServer.mockRejectedValue(new Error('offline'));
  const engine = await import('../src/lib/sync-client');
  await engine.configureSync(server, token);
  const posted = { ...job, url: 'https://example.com/job', urlKey: 'example.com/job' };
  await engine.editLocalApplication({ kind: 'record', job: { ...posted, requirements: ['Licence'] }, status: 'saved' });
  const again = await engine.editLocalApplication({
    kind: 'record', job: { ...posted, requirements: ['From the form page'], tasks: ['Deliver', 'Deliver'] }, status: 'applied',
  });
  await engine.kickSync();

  expect(again).toMatchObject({ requirements: ['Licence'], tasks: ['Deliver'] });
  expect(again).not.toHaveProperty('companyMeta');
  expect(storage.get('syncState')).toMatchObject({
    queue: [{ job: { requirements: ['Licence'] } }, { job: { requirements: ['Licence'], tasks: ['Deliver'] } }],
  });
});

it('saves posting text on record only when a job has none, never overwriting edited or cleared text', async () => {
  const engine = await import('../src/lib/sync-client');
  const posted = { ...job, url: 'https://example.com/job', urlKey: 'example.com/job' };
  const saved = await engine.editLocalApplication({
    kind: 'record', job: { ...posted, postingText: 'Read from the posting' }, status: 'saved',
  });
  expect(saved).toMatchObject({ postingText: 'Read from the posting' });

  // A later page with different text leaves the saved text alone.
  const later = await engine.editLocalApplication({
    kind: 'record', job: { ...posted, postingText: 'Different text' }, status: 'filled',
  });
  expect(later).toMatchObject({ postingText: 'Read from the posting' });

  // Text the owner edited (here as it arrives from the other side) is never overwritten by recording.
  if (!saved) throw new Error('Expected the job to be saved');
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { postingText: 'Edited on the web' } });
  const edited = await engine.editLocalApplication({
    kind: 'record', job: { ...posted, postingText: 'From the page again' }, status: 'applied',
  });
  expect(edited).toMatchObject({ postingText: 'Edited on the web' });

  // A cleared text is a deliberate value, not an absent one, so recording does not fill it again.
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { postingText: '' } });
  const cleared = await engine.editLocalApplication({
    kind: 'record', job: { ...posted, postingText: 'From the page again' }, status: 'applied' },
  );
  expect(cleared).toMatchObject({ postingText: '' });
  expect(storage.get('applications')).toEqual([expect.objectContaining({ postingText: '' })]);

  // A form page without a description keeps the text the posting page saved.
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { postingText: 'Read from the posting' } });
  const noDescription = await engine.editLocalApplication({ kind: 'record', job: posted, status: 'applied' });
  expect(noDescription).toMatchObject({ postingText: 'Read from the posting' });

  // A job recorded without any text before this feature gets text once a page has it.
  const fresh = await engine.editLocalApplication({ kind: 'record', job: { ...job, title: 'Old job' }, status: 'saved' });
  if (!fresh) throw new Error('Expected the job to be saved');
  expect(fresh).not.toHaveProperty('postingText');
  const filled = await engine.editLocalApplication({
    kind: 'record', job: { ...job, title: 'Old job', postingText: 'Saved now' }, status: 'applied',
  });
  expect(filled).toMatchObject({ postingText: 'Saved now' });
});

it('keeps posting details through an older server’s answers, and takes an explicit clear', async () => {
  const engine = await import('../src/lib/sync-client');
  const pulled: object[] = [];
  storage.set('applications', [{ ...local, ...details }]);
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: pulled.splice(0), cursor: 1, more: false, epoch: originalEpoch });
    const sent = JSON.parse(String(init.body));
    const { companyMeta: _, requirements: __, tasks: ___, ...known } = sent.job;
    return Response.json({ kind: 'upsert', job: { ...known, id: 'server-job' } });
  });
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([expect.objectContaining({ id: 'server-job', ...details })]);

  const { postingText: _, ...older } = local;
  pulled.push({ kind: 'upsert', job: { ...older, id: 'server-job', updatedAt: 2 } });
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([expect.objectContaining(details)]);

  const cleared = { companyMeta: {}, requirements: [], tasks: [] };
  pulled.push({ kind: 'upsert', job: { ...older, id: 'server-job', ...cleared, updatedAt: 3 } });
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([expect.objectContaining(cleared)]);
});

it('cleans a restored backup’s details before they are stored or pushed', async () => {
  const engine = await import('../src/lib/sync-client');
  wireRestore(engine);
  const { restoreJson } = await import('../src/lib/backup');
  const backup = {
    profile: {}, experience: [], education: [], resume: null, coverLetter: null, answers: [], settings: {},
    applications: [{ ...local, companyMeta: { website: 'javascript:alert(1)', salary: 'a\u0000b' }, requirements: [' x ', 'x', ''] }],
  };
  await expect(restoreJson(JSON.stringify({ format: 'jobfill-backup', version: 2, ...backup })))
    .resolves.toEqual({ applications: 1, answers: 0, variants: 0, links: 0 });
  expect(storage.get('applications')).toEqual([expect.objectContaining({ companyMeta: { salary: 'ab' }, requirements: ['x'] })]);
});

it('never sends work history values in a sync push', async () => {
  const engine = await import('../src/lib/sync-client');
  const marker = 'MARKER-WORK-HISTORY-9f3';
  storage.set('experience', [{
    title: marker, company: `${marker} GmbH`, location: 'Hamburg', startMonth: '2021-03', endMonth: '', current: true, description: marker,
  }]);
  storage.set('education', [{
    school: `${marker} Universität`, degree: marker, field: 'Informatik', startMonth: '2015-10', endMonth: '2017-09', years: '', grade: marker,
  }]);
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => (
    init.method === 'POST' ? Response.json(JSON.parse(String(init.body))) : Response.json({ changes: [], cursor: 0, more: false, epoch: originalEpoch })
  ));
  await engine.configureSync(server, token);
  await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
  await engine.kickSync();

  expect(fetchServer.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
  const sent = fetchServer.mock.calls.map(([url, init]) => `${String(url)} ${init?.body ?? ''}`).join('\n');
  expect(sent).not.toContain(marker);
  expect(sent).not.toContain('jobTitle');
  expect(JSON.stringify(storage.get('syncState'))).not.toContain(marker);
  expect(storage.get('experience')).toMatchObject([{ title: marker }]);
});
// The accent colour: one setting the extension and the web app share. The server is src/lib/sync-protocol.ts's other end.
describe('the accent colour', () => {
  type Remote = { value: string; at: number } | null | undefined;
  /** A server's accent as web/lib/accent-store.ts keeps it: a push replaces it only when later. `undefined` is an older server. */
  function accentServer(initial: Remote) {
    const state = { accent: initial };
    fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
      if (init.method === 'POST') {
        const sent = JSON.parse(String(init.body));
        if (sent.kind !== 'accent' || state.accent === undefined) return Response.json({ error: 'Check the job change.' }, { status: 400 });
        if (!state.accent || sent.updatedAt > state.accent.at) state.accent = { value: sent.accent, at: sent.updatedAt };
        return Response.json(state.accent);
      }
      return Response.json({ changes: [], cursor: 0, more: false, epoch: originalEpoch, ...(state.accent !== undefined && { accent: state.accent }) });
    });
    return state;
  }
  const accentPosts = () => posts().filter((body) => body.kind === 'accent');
  const stored = () => ({ accent: storage.get('accent'), at: storage.get('accentAt') });

  it('goes to the server when it is picked here, and is not sent again once the server has it', async () => {
    const remote = accentServer(null);
    const engine = await import('../src/lib/sync-client');
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(accentPosts()).toEqual([]);

    now = 200_000;
    await engine.saveLocalAccent('rose');
    await engine.kickSync();
    await engine.kickSync();

    expect(accentPosts()).toEqual([{ kind: 'accent', accent: 'rose', updatedAt: 200_000 }]);
    expect(keysOf(accentPosts()[0])).toEqual(SYNC_ACCENT_MUTATION_KEYS);
    expect(remote.accent).toEqual({ value: 'rose', at: 200_000 });
    expect(stored()).toEqual({ accent: 'rose', at: 200_000 });
    expect(await engine.getSyncStatus()).toMatchObject({ error: undefined, pending: 0 });
  });

  it('comes from the server when it is picked there, and a pick made here later wins back', async () => {
    const remote = accentServer({ value: 'orchid', at: 150_000 });
    storage.set('accent', 'teal');
    storage.set('accentAt', 100_000);
    const engine = await import('../src/lib/sync-client');
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'orchid', at: 150_000 });
    expect(accentPosts()).toEqual([]);

    now = 300_000;
    remote.accent = { value: 'indigo', at: 250_000 };
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'indigo', at: 250_000 });

    now = 400_000;
    await engine.saveLocalAccent('yellow');
    remote.accent = { value: 'rose', at: 399_999 };
    await engine.kickSync();
    expect(remote.accent).toEqual({ value: 'yellow', at: 400_000 });
    expect(stored()).toEqual({ accent: 'yellow', at: 400_000 });
  });

  it('keeps the later choice when the two sides disagree, and leaves a tie on the server’s theme', async () => {
    const engine = await import('../src/lib/sync-client');
    storage.set('accent', 'yellow');
    storage.set('accentAt', 500_000);
    const remote = accentServer({ value: 'rose', at: 400_000 });
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(remote.accent).toEqual({ value: 'yellow', at: 500_000 });

    remote.accent = { value: 'rose', at: 500_000 };
    accentPosts().length = 0;
    fetchServer.mockClear();
    now += 300_000;
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'rose', at: 500_000 });
    expect(accentPosts()).toEqual([]);

    // The same theme at another time moves nothing over the wire, only the time kept here.
    storage.set('accentAt', 450_000);
    remote.accent = { value: 'rose', at: 440_000 };
    now += 300_000;
    await engine.kickSync();
    expect(accentPosts()).toEqual([]);
    expect(stored()).toEqual({ accent: 'rose', at: 440_000 });
  });

  it('is never overridden by a choice made before sync carried it, and never sent over a server with none', async () => {
    const engine = await import('../src/lib/sync-client');
    storage.set('accent', 'rose');
    const remote = accentServer(null);
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(accentPosts()).toEqual([]);
    expect(stored()).toEqual({ accent: 'rose', at: undefined });

    remote.accent = { value: 'orchid', at: 120_000 };
    now += 300_000;
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'orchid', at: 120_000 });
  });

  it('works against an older server whose pull has no accent: nothing is sent and the local choice stays', async () => {
    const remote = accentServer(undefined);
    storage.set('accent', 'rose');
    storage.set('accentAt', 100_000);
    const engine = await import('../src/lib/sync-client');
    await engine.configureSync(server, token);
    await engine.kickSync();
    now = 200_000;
    await engine.saveLocalAccent('indigo');
    await engine.kickSync();

    expect(remote.accent).toBeUndefined();
    expect(fetchServer.mock.calls.filter(([, init]) => init.method === 'POST')).toEqual([]);
    expect(stored()).toEqual({ accent: 'indigo', at: 200_000 });
    expect(await engine.getSyncStatus()).toMatchObject({ error: undefined });
  });

  it('keeps a pull readable when the server names a theme this build doesn’t know', async () => {
    accentServer({ value: 'chartreuse', at: 900_000 });
    storage.set('accent', 'rose');
    storage.set('accentAt', 100_000);
    const engine = await import('../src/lib/sync-client');
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'rose', at: 100_000 });
    expect(accentPosts()).toEqual([]);
    expect(await engine.getSyncStatus()).toMatchObject({ error: undefined });
  });

  it('refuses a value that is not a theme and stores nothing, from a page or from a server', async () => {
    const engine = await import('../src/lib/sync-client');
    storage.set('accent', 'rose');
    storage.set('accentAt', 100_000);
    for (const bad of ['mauve', 'Teal', '', undefined, null, 3, {}]) {
      await expect(engine.saveLocalAccent(bad)).rejects.toThrow('accent colours');
    }
    accentServer({ value: '__proto__', at: 900_000 });
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'rose', at: 100_000 });
    expect(fetchServer.mock.calls.filter(([, init]) => init.method === 'POST')).toEqual([]);
  });

  it('stays local with sync off, and is sent the first time sync runs', async () => {
    const engine = await import('../src/lib/sync-client');
    now = 150_000;
    await engine.saveLocalAccent('orchid');
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'orchid', at: 150_000 });
    expect(fetchServer).not.toHaveBeenCalled();

    const remote = accentServer(null);
    await engine.configureSync(server, token);
    await engine.kickSync();
    expect(remote.accent).toEqual({ value: 'orchid', at: 150_000 });
  });

  it('settles on the time the server stored when this clock runs ahead, instead of sending every run', async () => {
    const remote = accentServer({ value: 'teal', at: 1_000 });
    const engine = await import('../src/lib/sync-client');
    await engine.configureSync(server, token);
    await engine.kickSync();
    now = 9_000_000;
    await engine.saveLocalAccent('rose');
    // The server counts a time ahead of its own clock as now.
    fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
      if (init.method === 'POST') {
        remote.accent = { value: JSON.parse(String(init.body)).accent, at: 5_000 };
        return Response.json(remote.accent);
      }
      return Response.json({ changes: [], cursor: 0, more: false, epoch: originalEpoch, accent: remote.accent });
    });
    await engine.kickSync();
    await engine.kickSync();
    expect(accentPosts()).toHaveLength(1);
    expect(stored()).toEqual({ accent: 'rose', at: 5_000 });
  });

  it('carries on when the server refuses the colour, with the jobs synced and no error shown', async () => {
    const engine = await import('../src/lib/sync-client');
    await engine.editLocalApplication({ kind: 'record', job, status: 'saved' });
    fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
      if (init.method === 'POST') {
        const sent = JSON.parse(String(init.body));
        return sent.kind === 'accent' ? Response.json({ error: 'no' }, { status: 400 }) : Response.json(sent);
      }
      return Response.json({ changes: [], cursor: 0, more: false, epoch: originalEpoch, accent: null });
    });
    await engine.configureSync(server, token);
    now = 200_000;
    await engine.saveLocalAccent('rose');
    await engine.kickSync();
    expect(stored()).toEqual({ accent: 'rose', at: 200_000 });
    expect(await engine.getSyncStatus()).toMatchObject({ pending: 0, error: undefined });
  });

  it('is not written by a backup restore, which only writes the keys a backup holds', async () => {
    const engine = await import('../src/lib/sync-client');
    wireRestore(engine);
    const { restoreJson } = await import('../src/lib/backup');
    storage.set('accent', 'rose');
    storage.set('accentAt', 100_000);
    await restoreJson(JSON.stringify({
      format: 'jobfill-backup', version: 2, profile: {}, resume: null, coverLetter: null, answers: [], applications: [],
      settings: {}, accent: 'indigo', accentAt: 999,
    }));
    expect(stored()).toEqual({ accent: 'rose', at: 100_000 });
  });
});

const variant = {
  id: '6f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Backend, English', fileName: 'cv-en.pdf',
  type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1,
};

it('pushes a job without any variant data, key for key, with the default settings', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('variants', [variant]);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!saved) throw new Error('Expected the job to be saved');
  expect(storage.get('variantLinks')).toMatchObject({ [saved.id]: { variantId: variant.id, source: 'chosen' } });

  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => init.method === 'POST'
    ? Response.json(JSON.parse(String(init.body)))
    : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.configureSync(server, token);
  await engine.kickSync();

  const push = fetchServer.mock.calls.find(([, init]) => init.method === 'POST');
  if (!push) throw new Error('Expected the job to be pushed');
  const sent = JSON.parse(String(push[1].body));
  // Today's shape, key for key: the local variant link adds nothing to a sync payload.
  expect(Object.keys(sent.job).sort()).toEqual([
    'appliedAt', 'company', 'createdAt', 'history', 'id', 'location', 'notes', 'source', 'status',
    'title', 'updatedAt', 'url', 'urlKey',
  ]);
  expect(sent).toEqual({ kind: 'upsert', job: saved });
  expect(JSON.stringify(sent)).not.toContain(variant.id);
  expect(JSON.stringify(sent)).not.toContain(variant.name);
  expect('variantSync' in DEFAULT_SETTINGS).toBe(false);
});

it('gives a job that arrives by pull no invented variant link', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('variants', [variant]);
  const remote: Application = {
    id: 'server-job', ...job, status: 'applied', appliedAt: 5, createdAt: 1, updatedAt: 5, notes: '', history: [],
  };
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => init.method === 'POST'
    ? Response.json(JSON.parse(String(init.body)))
    : Response.json({ changes: [{ kind: 'upsert', job: remote }], cursor: 1, more: false }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([remote]);
  expect(storage.get('variantLinks') ?? {}).toEqual({});
});

it('moves a variant link to the server’s id when a push renames the job', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('variants', [variant]);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!saved) throw new Error('Expected the job to be saved');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 1, more: false });
    const sent: SyncMutation = JSON.parse(String(init.body));
    return Response.json({ kind: 'upsert', job: { ...(sent.kind === 'upsert' ? sent.job : saved), id: 'server job/1' } });
  });
  await engine.configureSync(server, token);
  await engine.kickSync();
  const links = storage.get('variantLinks') as Record<string, { variantId: string }>;
  expect(links['server job/1']).toMatchObject({ variantId: variant.id });
  expect(links[saved.id]).toBeUndefined();
});

it('drops a variant link when the server deletes the job', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('variants', [variant]);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!saved) throw new Error('Expected the job to be saved');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => init.method === 'POST'
    ? Response.json(JSON.parse(String(init.body)))
    : Response.json({ changes: [], cursor: 1, more: false }));
  await engine.configureSync(server, token);
  await engine.kickSync();
  expect(storage.get('variantLinks')).toMatchObject({ [saved.id]: { variantId: variant.id } });

  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => init.method === 'POST'
    ? Response.json(JSON.parse(String(init.body)))
    : Response.json({ changes: [{ kind: 'delete', id: saved.id }], cursor: 2, more: false }));
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([]);
  expect(storage.get('variantLinks')).toEqual({});
});

it('drops a variant link when a pushed delete comes back under the server’s id', async () => {
  const engine = await import('../src/lib/sync-client');
  storage.set('variants', [variant]);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!saved) throw new Error('Expected the job to be saved');
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ changes: [], cursor: 1, more: false });
    const sent: SyncMutation = JSON.parse(String(init.body));
    if (sent.kind === 'delete') return Response.json({ kind: 'delete', id: `server-${sent.id}` });
    if (sent.kind !== 'upsert') return Response.json(sent);
    return Response.json({ kind: 'upsert', job: { ...sent.job, id: `server-${sent.job.id}` } });
  });
  await engine.configureSync(server, token);
  await engine.kickSync();
  const serverId = `server-${saved.id}`;
  expect(storage.get('variantLinks')).toMatchObject({ [serverId]: { variantId: variant.id } });

  await engine.editLocalApplication({ kind: 'delete', id: serverId });
  await engine.kickSync();
  expect(storage.get('applications')).toEqual([]);
  expect(storage.get('variantLinks')).toEqual({});
});

/** Routes a restore's messages to the freshly imported background module. */
function wireRestore(engine: typeof import('../src/lib/sync-client')) {
  for (const type of ['restore-part', 'restore-commit', 'restore-abort']) {
    background[type] = (message) => engine.handleRestoreMessage(message as never);
  }
}

/** The writes that changed the data, leaving out staged parts and the list of keys to delete. */
const commits = () => writes.filter((items) => 'applications' in items);

it('restores variant files in the same write and keeps merging jobs when sync has state', async () => {
  const engine = await import('../src/lib/sync-client');
  const { restoreJson } = await import('../src/lib/backup');
  wireRestore(engine);
  // Configure sync first: the restore then takes the merge path instead of replacing the job list.
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.configureSync(server, token);

  const local: Application = {
    id: 'local-job', ...job, status: 'applied', appliedAt: 10, createdAt: 1, updatedAt: 10, notes: '', history: [],
  };
  const newer: Application = { ...local, id: 'restored-job', company: 'Beta', updatedAt: 20 };
  const older: Application = { ...local, company: 'Older copy', updatedAt: 5 };
  storage.set('applications', [local]);
  writes.length = 0;

  const variantId = '6f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
  const text = JSON.stringify({
    format: 'jobfill-backup',
    version: 2,
    applications: [older, newer],
    variants: [{
      ...variant, id: variantId, size: 3, deletedAt: null,
      file: { name: 'cv-en.pdf', type: 'application/pdf', size: 3, dataUrl: 'data:application/pdf;base64,AAAA' },
    }],
    variantLinks: { 'restored-job': { variantId, at: 300, source: 'chosen', corrections: [] } },
  });

  await expect(restoreJson(text)).resolves.toEqual({ applications: 2, answers: 0, variants: 1, links: 1 });
  // The newer local copy wins, the restored job is added, and the variant and its bytes land together.
  expect(storage.get('applications')).toEqual([local, newer]);
  expect(storage.get(`variant:${variantId}`)).toEqual({
    name: 'cv-en.pdf', type: 'application/pdf', size: 3, dataUrl: 'data:application/pdf;base64,AAAA',
  });
  expect(storage.get('variantLinks')).toEqual({ 'restored-job': { variantId, at: 300, source: 'chosen', corrections: [] } });
  expect(storage.get('syncState')).toMatchObject({ url: server, token });
  // Only jobs enter the sync queue: none of the local variant or link data travels with them.
  const syncState = storage.get('syncState') as { queue: { kind: string; job?: Record<string, unknown> }[] };
  expect(syncState.queue.length).toBeGreaterThan(0);
  expect(syncState.queue.every((item) => item.kind === 'upsert' && item.job !== undefined)).toBe(true);
  expect(JSON.stringify(syncState)).not.toContain('data:application/pdf');
  expect(JSON.stringify(syncState)).not.toContain(variantId);
  // One write holds the merged jobs, links, variants, bytes and the queued pushes.
  expect(commits()).toHaveLength(1);
  expect(Object.keys(commits()[0]!)).toEqual(expect.arrayContaining([
    'applications', 'variantLinks', 'variants', `variant:${variantId}`, 'syncState',
  ]));
  const elsewhere = writes.filter((items) => items !== commits()[0]).flatMap(Object.keys);
  // Sync itself may record a failure while the server is offline; nothing else touches the data.
  expect(elsewhere.filter((key) => !key.startsWith('restore:') && key !== 'pendingRemovals' && key !== 'syncState')).toEqual([]);
});

const variantBytes = { name: 'cv-en.pdf', type: 'application/pdf', size: 10, dataUrl: 'data:application/pdf;base64,AAAAAAAAAAAAAA==' };

/** A version 2 backup file as Settings hands it to the background. */
const backupTextV2 = (data: Record<string, unknown>) => JSON.stringify({ format: 'jobfill-backup', version: 2, ...data });

it('keeps the link of a local job the backup doesn’t contain', async () => {
  const engine = await import('../src/lib/sync-client');
  const { restoreJson } = await import('../src/lib/backup');
  wireRestore(engine);
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.configureSync(server, token);
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, variantBytes);
  const local = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!local) throw new Error('Expected the local job to be saved');

  const remote: Application = {
    id: 'remote-job', ...job, title: 'Other', status: 'applied', appliedAt: 5, createdAt: 1, updatedAt: 5,
    notes: '', history: [],
  };
  await restoreJson(backupTextV2({ applications: [remote] }));

  expect(storage.get('applications')).toEqual([local, remote]);
  expect(storage.get('variantLinks')).toMatchObject({
    [local.id]: { variantId: variant.id, source: 'chosen', corrections: [] },
  });
  // The backup doesn't know this résumé; the surviving link still needs it.
  expect(storage.get('variants')).toEqual([variant]);
  expect(storage.get(`variant:${variant.id}`)).toEqual(variantBytes);
});

it('keeps the local link of a job the backup would replace with an older copy', async () => {
  const engine = await import('../src/lib/sync-client');
  const { restoreJson } = await import('../src/lib/backup');
  wireRestore(engine);
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.configureSync(server, token);
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, variantBytes);
  const local = await engine.editLocalApplication({ kind: 'record', job, status: 'applied', variantId: variant.id });
  if (!local) throw new Error('Expected the local job to be saved');

  const older = { ...local, updatedAt: local.updatedAt - 10 };
  const otherVariant = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';
  await restoreJson(backupTextV2({
    applications: [older],
    variantLinks: { [local.id]: { variantId: otherVariant, at: 1, source: 'chosen', corrections: [] } },
  }));

  expect(storage.get('applications')).toEqual([local]);
  expect(storage.get('variantLinks')).toMatchObject({
    [local.id]: { variantId: variant.id, at: local.updatedAt, source: 'chosen' },
  });
  expect(storage.get('variants')).toEqual([variant]);
  expect(storage.get(`variant:${variant.id}`)).toEqual(variantBytes);
});

/** A live variant as a v2 backup nests it. */
const nested = (id: string, size = 3) => {
  const dataUrl = `data:application/pdf;base64,${Buffer.alloc(size).toString('base64')}`;
  return { ...variant, id, size, deletedAt: null, file: { name: 'cv.pdf', type: 'application/pdf', size, dataUrl } };
};
const otherId = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';

async function syncedEngine() {
  const engine = await import('../src/lib/sync-client');
  const { restoreJson } = await import('../src/lib/backup');
  wireRestore(engine);
  fetchServer.mockRejectedValue(new Error('offline'));
  await engine.configureSync(server, token);
  return { engine, restoreJson };
}

const synced: Application = {
  id: 'synced-job', ...job, status: 'applied', appliedAt: 10, createdAt: 1, updatedAt: 10, notes: '', history: [],
};

it('recovers a missing link for a job pulled before the restore, and counts it', async () => {
  const { restoreJson } = await syncedEngine();
  storage.set('applications', [synced]);
  const theirs = { variantId: otherId, at: 5, source: 'chosen', corrections: [] };
  await expect(restoreJson(backupTextV2({
    applications: [synced], variants: [nested(otherId)], variantLinks: { [synced.id]: theirs },
  }))).resolves.toMatchObject({ links: 1 });
  expect(storage.get('variantLinks')).toEqual({ [synced.id]: theirs });
});

it.each([
  ['the same age', synced.updatedAt],
  ['newer', synced.updatedAt + 5],
])('keeps a correction made after the backup when the backup’s job is %s, and counts no link', async (_age, updatedAt) => {
  const { restoreJson } = await syncedEngine();
  storage.set('applications', [synced]);
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, variantBytes);
  const corrected = {
    variantId: variant.id, at: 5, source: 'chosen', corrections: [{ from: otherId, to: variant.id, at: 50 }],
  };
  storage.set('variantLinks', { [synced.id]: corrected });
  await expect(restoreJson(backupTextV2({
    applications: [{ ...synced, updatedAt }],
    variants: [nested(otherId)],
    variantLinks: { [synced.id]: { variantId: otherId, at: 5, source: 'chosen', corrections: [] } },
  }))).resolves.toMatchObject({ links: 0 });
  expect(storage.get('variantLinks')).toEqual({ [synced.id]: corrected });
  expect(storage.get(`variant:${variant.id}`)).toEqual(variantBytes);
});

it('refuses a merge that would keep more variants than allowed, and changes nothing', async () => {
  const { restoreJson } = await syncedEngine();
  storage.set('applications', [synced]);
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, variantBytes);
  storage.set('variantLinks', { [synced.id]: { variantId: variant.id, at: 5, source: 'chosen', corrections: [] } });
  const before = structuredClone(Object.fromEntries(storage));
  const six = Array.from({ length: 6 }, () => nested(crypto.randomUUID()));
  await expect(restoreJson(backupTextV2({ variants: six }))).rejects.toThrow(/7 résumé variants/);
  const after = Object.fromEntries(storage);
  delete after.pendingRemovals;
  expect(after).toEqual({ ...before, syncState: after.syncState });
  expect(commits()).toHaveLength(0);
});

it('pins the synced job fields named in PRODUCT.md', () => {
  expect(Object.keys(syncApplication.shape)).toEqual([
    'id', 'company', 'title', 'location', 'url', 'urlKey', 'source', 'status', 'appliedAt',
    'createdAt', 'updatedAt', 'notes', 'postingText', 'companyMeta', 'requirements', 'tasks', 'history', 'undid',
  ]);
});

it('sends an extension undo as an upsert with the exact undone event as its marker', async () => {
  const engine = await import('../src/lib/sync-client');
  const pushed: SyncMutation[] = [];
  fetchServer.mockImplementation(async (_url: URL, init: RequestInit) => {
    if (init.method === 'POST') {
      const sent: SyncMutation = JSON.parse(String(init.body));
      pushed.push(sent);
      return Response.json(sent);
    }
    return Response.json({ changes: [], cursor: 1, more: false });
  });
  await engine.configureSync(server, token);
  const saved = await engine.editLocalApplication({ kind: 'record', job, status: 'applied' });
  if (!saved) throw new Error('Expected the job to be saved');
  fetchServer.mockClear();
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'interviewing' } });
  await engine.kickSync();
  expect(pushed.map((mutation) => mutation.kind === 'upsert' && mutation.job.status)).toEqual(['applied', 'interviewing']);
  pushed.length = 0;

  const undone = await engine.editLocalApplication({ kind: 'undo', id: saved.id, expected: 'interviewing' });
  await engine.kickSync();
  expect(undone).toMatchObject({ status: 'applied' });
  expect(pushed).toMatchObject([{
    kind: 'upsert',
    job: {
      id: saved.id,
      status: 'applied',
      history: [{ status: 'applied', at: expect.any(Number) }],
      undid: { status: 'interviewing', at: expect.any(Number) },
    },
  }]);
  // The marker is in the queue item only, and is gone with it after the push.
  const stored = (storage.get('applications') as Application[])[0];
  expect(stored?.history.map((entry) => entry.status)).toEqual(['applied']);
  expect(stored).not.toHaveProperty('undid');

  // A later ordinary edit never carries the marker again.
  pushed.length = 0;
  await engine.editLocalApplication({ kind: 'update', id: saved.id, patch: { notes: 'Later' } });
  await engine.kickSync();
  expect(pushed).toHaveLength(1);
  expect(pushed[0]).not.toHaveProperty('job.undid');
});
