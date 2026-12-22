import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  listeners: {
    message: [] as ((message: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown)[],
    alarm: [] as ((alarm: { name: string }) => void)[],
  },
  permissionAdded: [] as (() => void)[],
  notifications: undefined as undefined | {
    create: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    onClicked: { addListener: ReturnType<typeof vi.fn> };
  },
  setBadge: vi.fn(async (_details: { text: string }) => undefined),
  createTab: vi.fn(async (_details: { url: string }) => undefined),
  permission: true,
}));

vi.mock('wxt/utils/define-background', () => ({ defineBackground: (main: () => void) => ({ main }) }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => {
          if (Array.isArray(key)) return Object.fromEntries(key.map((item) => [item, structuredClone(h.storage.get(item))]));
          return { [key]: structuredClone(h.storage.get(key)) };
        },
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
        },
        remove: async (keys: string | string[]) => {
          for (const key of [keys].flat()) h.storage.delete(key);
        },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn: (typeof h.listeners.message)[number]) => h.listeners.message.push(fn) },
    },
    tabs: { create: h.createTab, query: async () => [{ id: 1 }], sendMessage: async () => undefined },
    alarms: {
      create: async () => {}, get: async () => undefined, clear: async () => true,
      onAlarm: { addListener: (fn: (typeof h.listeners.alarm)[number]) => h.listeners.alarm.push(fn) },
    },
    commands: { onCommand: { addListener: () => {} } },
    scripting: { executeScript: async () => [] },
    downloads: { download: async () => 1 },
    get notifications() { return h.notifications; },
    permissions: {
      contains: async () => h.permission,
      onAdded: { addListener: (listener: () => void) => h.permissionAdded.push(listener) },
    },
    action: { setBadgeText: h.setBadge },
  },
}));

const server = 'https://jobs.example.com';
const otherServer = 'https://other.example.com';
const token = 'x'.repeat(43);
const dashboard = { url: 'chrome-extension://abc/dashboard.html' };
const fetchMock = vi.fn();

function syncOn(url = server) {
  h.storage.set('syncState', { url, token, generation: 'g1', cursor: 0, queue: [] });
  h.storage.set('settings', { ...DEFAULT_SETTINGS, desktopNotifications: false });
}

async function startBackground() {
  vi.resetModules();
  const { default: background } = await import('../src/entrypoints/background');
  (background as unknown as { main: () => void }).main();
}

function send(message: unknown, sender = dashboard): Promise<unknown> {
  return new Promise((resolve) => {
    for (const listener of h.listeners.message) listener(message, sender, resolve);
  });
}

function deferred() {
  let release!: (response: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release };
}

const within = <T>(promise: Promise<T>, ms = 200): Promise<T | 'TIMEOUT'> =>
  Promise.race([promise, new Promise<'TIMEOUT'>((resolve) => { setTimeout(() => resolve('TIMEOUT'), ms); })]);

beforeEach(() => {
  h.storage.clear();
  h.listeners.message.length = 0;
  h.listeners.alarm.length = 0;
  h.permissionAdded.length = 0;
  h.notifications = undefined;
  h.setBadge.mockClear();
  h.createTab.mockClear();
  h.permission = true;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('watches notification clicks once the optional notifications permission is added, without registering twice', async () => {
  await startBackground();
  expect(h.permissionAdded.length).toBeGreaterThan(0);

  const onClicked = { addListener: vi.fn() };
  h.notifications = { create: vi.fn(), clear: vi.fn(), onClicked };
  for (const listener of h.permissionAdded) listener();
  expect(onClicked.addListener).toHaveBeenCalledTimes(1);
  for (const listener of h.permissionAdded) listener();
  expect(onClicked.addListener).toHaveBeenCalledTimes(1);
});

it('watches notification clicks at start when the API is already there, and on permission added only once', async () => {
  const onClicked = { addListener: vi.fn() };
  h.notifications = { create: vi.fn(), clear: vi.fn(), onClicked };
  await startBackground();
  expect(onClicked.addListener).toHaveBeenCalledTimes(1);
  for (const listener of h.permissionAdded) listener();
  expect(onClicked.addListener).toHaveBeenCalledTimes(1);
});

it('answers Sync now before the notifications check finishes', async () => {
  syncOn();
  h.storage.set('syncState', {
    url: server, token, generation: 'g1', cursor: 0, queue: [], failures: 5,
  });
  const notifications = deferred();
  fetchMock.mockImplementation((url: URL) => {
    if (String(url).endsWith('/api/notifications')) return notifications.promise;
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  await startBackground();

  const reply = await within(send({ type: 'sync-now' }));
  expect(reply).toMatchObject({ ok: false, error: expect.stringContaining('failed 5 times') });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(new URL('/api/notifications', server), expect.anything()));
  notifications.release(Response.json({ events: [], total: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('answers sync-open before the notifications check finishes', async () => {
  syncOn();
  const notifications = deferred();
  fetchMock.mockImplementation((url: URL) => {
    if (String(url).endsWith('/api/sync')) return Promise.resolve(Response.json({ changes: [], cursor: 1, more: false }));
    if (String(url).endsWith('/api/notifications')) return notifications.promise;
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  await startBackground();

  const reply = await within(send({ type: 'sync-open' }));
  expect(reply).not.toBe('TIMEOUT');
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(new URL('/api/notifications', server), expect.anything()));
  notifications.release(Response.json({ events: [], total: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('answers sync-enable after resetting a changed connection, before the notifications check finishes', async () => {
  syncOn();
  h.storage.set('waitingNotifications', {
    url: server, generation: 'g1', events: [], total: 0,
  });
  h.storage.set('notificationSeen', ['old']);
  h.storage.set('notificationNotified', ['old']);
  const notifications = deferred();
  let keysWhenFetched: unknown;
  fetchMock.mockImplementation((url: URL) => {
    if (String(url).endsWith('/api/sync')) return Promise.resolve(Response.json({ changes: [], cursor: 1, more: false }));
    if (String(url).endsWith('/api/notifications')) {
      keysWhenFetched = {
        waiting: h.storage.get('waitingNotifications'),
        seen: h.storage.get('notificationSeen'),
        notified: h.storage.get('notificationNotified'),
      };
      return notifications.promise;
    }
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  await startBackground();

  const reply = await within(send({ type: 'sync-enable', url: otherServer, token }));
  expect(reply).toEqual({ ok: true });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(new URL('/api/notifications', otherServer), expect.anything()));
  expect(keysWhenFetched).toEqual({ waiting: undefined, seen: undefined, notified: undefined });
  notifications.release(Response.json({ events: [], total: 0 }, { headers: { 'x-izipply-version': 'v9.9.9' } }));
  await vi.waitFor(() => expect(h.storage.get('waitingNotifications')).toMatchObject({ url: otherServer, serverVersion: 'v9.9.9' }));
});

it('answers sync-pair after resetting a changed connection, before the notifications check finishes', async () => {
  syncOn();
  h.storage.set('waitingNotifications', { url: server, generation: 'g1', events: [], total: 0 });
  const issued = 'P'.repeat(43);
  const notifications = deferred();
  let keysWhenFetched: unknown;
  fetchMock.mockImplementation((url: URL) => {
    if (String(url).endsWith('/api/pair')) return Promise.resolve(Response.json({ token: issued }));
    if (String(url).endsWith('/api/sync')) return Promise.resolve(Response.json({ changes: [], cursor: 1, more: false }));
    if (String(url).endsWith('/api/notifications')) {
      keysWhenFetched = h.storage.get('waitingNotifications');
      return notifications.promise;
    }
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  await startBackground();

  const reply = await within(send({ type: 'sync-pair', url: otherServer, code: 'ABCD2345' }));
  expect(reply).toEqual({ ok: true });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(new URL('/api/notifications', otherServer), expect.anything()));
  expect(keysWhenFetched).toBeUndefined();
  notifications.release(Response.json({ events: [], total: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
});
