import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { EMAIL_KINDS, inviteDisagrees, isUnsure, kindStatus, settledKind, suggestedStatus } from '../src/lib/email-status';
import {
  NOTIFICATION_COMPANY_MAX, NOTIFICATION_KIND_LABEL, NOTIFICATION_KIND_STATUS, NOTIFICATION_KINDS, NOTIFICATION_LIMIT,
  notificationHeading,
} from '../src/lib/notifications';
import { notificationFeed } from '../src/lib/notifications-protocol';
import { NOTIFIED_KEY, SEEN_KEY, WAITING_KEY, markAllSeen, remember } from '../src/lib/notifications-state';

const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  setBadge: vi.fn(async (_details: { text: string }) => undefined),
  createNotification: vi.fn(async (_id: string, _options: Record<string, unknown>) => 'shown'),
  clearNotification: vi.fn(async (_id: string) => true),
  containsPermission: vi.fn(async () => true),
  createTab: vi.fn(async (_details: { url: string }) => undefined),
  onRefreshWrite: null as null | (() => Promise<void>),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: {
      get: async (key: string | string[]) => {
        if (Array.isArray(key)) return Object.fromEntries(key.map((item) => [item, structuredClone(h.storage.get(item))]));
        return { [key]: structuredClone(h.storage.get(key)) };
      },
      set: async (items: Record<string, unknown>) => {
        if (WAITING_KEY in items && h.onRefreshWrite) {
          const hook = h.onRefreshWrite;
          h.onRefreshWrite = null;
          await hook();
        }
        for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
      },
      remove: async (keys: string | string[]) => {
        for (const key of [keys].flat()) h.storage.delete(key);
      },
    } },
    runtime: { getURL: (path: string) => `chrome-extension://abc${path}` },
    tabs: { create: h.createTab },
    notifications: {
      create: h.createNotification,
      clear: h.clearNotification,
      onClicked: { addListener: () => {} },
    },
    permissions: { contains: h.containsPermission },
    action: { setBadgeText: h.setBadge },
  },
}));

const server = 'https://jobs.example.com';
const token = 'x'.repeat(43);
const fetchMock = vi.fn();

const event = (overrides: Record<string, unknown> = {}) => ({
  id: 'e1', type: 'reply', kind: 'rejected', company: 'Acme', title: 'Developer', jobId: 'job-1',
  at: 1_700_000_000_000, ...overrides,
});
const feedResponse = (...events: Record<string, unknown>[]) =>
  Response.json({ events, total: events.length });

function syncOn(generation = 'g1', url = server) {
  h.storage.set('syncState', { url, token, generation, cursor: 0, queue: [] });
}

function settings(desktopNotifications = true) {
  h.storage.set('settings', { ...DEFAULT_SETTINGS, desktopNotifications });
}

beforeEach(() => {
  h.storage.clear();
  h.setBadge.mockClear();
  h.createNotification.mockClear();
  h.clearNotification.mockClear();
  h.containsPermission.mockReset().mockResolvedValue(true);
  h.createTab.mockClear();
  h.onRefreshWrite = null;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  syncOn();
  settings();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('marks the first fetch after connecting as backlog, stores it for the popup and badge, and notifies nothing', async () => {
  const client = await import('../src/lib/notifications-client');
  const events = [
    event(),
    { id: 'found-1', type: 'found', kind: 'rejected', company: 'Foundco', title: 'Analyst', at: 1_700_000_000_000 },
  ];
  fetchMock.mockResolvedValue(feedResponse(...events));

  await client.refreshNotifications();

  expect(fetchMock).toHaveBeenCalledWith(new URL('/api/notifications', server), expect.objectContaining({
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  }));
  expect(h.createNotification).not.toHaveBeenCalled();
  expect(h.storage.get(WAITING_KEY)).toMatchObject({ url: server, generation: 'g1', events, total: 2 });
  expect(h.storage.get(NOTIFIED_KEY)).toEqual(['e1', 'found-1']);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '2' });

  await client.refreshNotifications();
  expect(h.createNotification).not.toHaveBeenCalled();
  expect(h.storage.get(NOTIFIED_KEY)).toEqual(['e1', 'found-1']);
});

it('notifies one event once across overlapping fetches and a service worker restart', async () => {
  h.storage.set(NOTIFIED_KEY, ['old']);
  const responses = [feedResponse(event({ id: 'new-1' })), feedResponse(event({ id: 'new-1' }))];
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  fetchMock.mockImplementation(async () => {
    await waiting;
    return responses.shift()!;
  });

  let client = await import('../src/lib/notifications-client');
  const first = client.refreshNotifications();
  const second = client.refreshNotifications();
  release();
  await Promise.all([first, second]);

  expect(h.createNotification).toHaveBeenCalledTimes(1);
  expect(h.createNotification).toHaveBeenCalledWith('jobfill-event:new-1', {
    type: 'basic', iconUrl: 'chrome-extension://abc/icon/128.png', title: 'Rejection from Acme', message: 'Developer',
  });
  expect(h.storage.get(NOTIFIED_KEY)).toEqual(['old', 'new-1']);

  vi.resetModules();
  client = await import('../src/lib/notifications-client');
  fetchMock.mockResolvedValue(feedResponse(event({ id: 'new-1' })));
  await client.refreshNotifications();
  expect(h.createNotification).toHaveBeenCalledTimes(1);
});

it('sums up several new events in one notification', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(NOTIFIED_KEY, ['old']);
  fetchMock.mockResolvedValue(feedResponse(
    event({ id: 'new-reply', type: 'reply' }),
    event({ id: 'new-found', type: 'found', jobId: undefined, company: 'Foundco', title: 'Analyst' }),
  ));

  await client.refreshNotifications();

  expect(h.createNotification).toHaveBeenCalledTimes(1);
  const [id, options] = h.createNotification.mock.calls[0]!;
  expect(id).toMatch(/^jobfill-summary:/);
  expect(options).toMatchObject({
    type: 'basic', iconUrl: 'chrome-extension://abc/icon/128.png',
    title: '2 new job emails', message: '1 reply to check and 1 application found in your email.',
  });
});

it('does not notify new events without the browser permission', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(NOTIFIED_KEY, ['old']);
  h.containsPermission.mockResolvedValue(false);
  fetchMock.mockResolvedValue(feedResponse(event({ id: 'new-1' })));

  await client.refreshNotifications();

  expect(h.containsPermission).toHaveBeenCalledWith({ permissions: ['notifications'] });
  expect(h.createNotification).not.toHaveBeenCalled();
  expect(h.storage.get(NOTIFIED_KEY)).toEqual(['old', 'new-1']);
});

it('treats an older server without the endpoint as no events, and a failed fetch as harmless to sync', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(WAITING_KEY, {
    url: server, generation: 'g1', events: [event()], total: 1,
  });
  h.storage.set(SEEN_KEY, ['e1']);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));

  await expect(client.refreshNotifications()).resolves.toBeUndefined();
  expect(h.storage.get(WAITING_KEY)).toMatchObject({ events: [], total: 0 });
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });
  expect(h.createNotification).not.toHaveBeenCalled();

  const before = structuredClone(h.storage.get('syncState'));
  h.storage.set(WAITING_KEY, { url: server, generation: 'g1', events: [event()], total: 1 });
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  await expect(client.refreshNotifications()).resolves.toBeUndefined();
  expect(h.storage.get('syncState')).toEqual(before);
  expect(h.storage.get(WAITING_KEY)).toMatchObject({ events: [event()], total: 1 });
  expect(h.createNotification).not.toHaveBeenCalled();

  fetchMock.mockResolvedValueOnce(new Response('not json', { status: 200 }));
  await expect(client.refreshNotifications()).resolves.toBeUndefined();
  fetchMock.mockResolvedValueOnce(Response.json({ events: [{ id: 'only-an-id' }], total: 1 }));
  await expect(client.refreshNotifications()).resolves.toBeUndefined();
  expect(h.createNotification).not.toHaveBeenCalled();
});

it('clears stored events, lists and the badge when sync pauses or another server connects, and ignores a late answer', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(WAITING_KEY, { url: server, generation: 'g1', events: [event()], total: 1 });
  h.storage.set(SEEN_KEY, ['e1']);
  h.storage.set(NOTIFIED_KEY, ['e1']);

  await client.resetNotifications();
  expect(h.storage.has(WAITING_KEY)).toBe(false);
  expect(h.storage.has(SEEN_KEY)).toBe(false);
  expect(h.storage.has(NOTIFIED_KEY)).toBe(false);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });

  // A fetch from before the reset answers afterwards: nothing is stored or notified.
  h.storage.set(NOTIFIED_KEY, ['old']);
  let release!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  const pending = client.refreshNotifications();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await client.resetNotifications();
  release(feedResponse(event({ id: 'late' })));
  await pending;
  expect(h.storage.has(WAITING_KEY)).toBe(false);
  expect(h.storage.has(SEEN_KEY)).toBe(false);
  expect(h.storage.has(NOTIFIED_KEY)).toBe(false);
  expect(h.createNotification).not.toHaveBeenCalled();
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });
});

it('ignores an answer from the previous connection when the sync state has moved on', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(NOTIFIED_KEY, ['old']);
  let release!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  const pending = client.refreshNotifications();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

  syncOn('g2', 'https://other.example.com');
  release(feedResponse(event({ id: 'late' })));
  await pending;
  expect(h.storage.has(WAITING_KEY)).toBe(false);
  expect(h.createNotification).not.toHaveBeenCalled();
});

it('marks all waiting events seen when the popup opens and clears the badge', async () => {
  h.storage.set(WAITING_KEY, { url: server, generation: 'g1', events: [event(), event({ id: 'e2' })], total: 2 });
  await markAllSeen();
  expect(h.storage.get(SEEN_KEY)).toEqual(['e1', 'e2']);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });
});

it('opens the job or Today on click and clears the notification', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(WAITING_KEY, {
    url: server, generation: 'g1', events: [event(), event({ id: 'e2', jobId: undefined })], total: 2,
  });
  await client.handleNotificationClick('jobfill-event:e1');
  expect(h.clearNotification).toHaveBeenCalledWith('jobfill-event:e1');
  expect(h.createTab).toHaveBeenLastCalledWith({ url: `${server}/jobs/job-1` });
  expect(h.storage.get(SEEN_KEY)).toEqual(['e1']);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '1' });

  await client.handleNotificationClick('jobfill-event:e2');
  expect(h.createTab).toHaveBeenLastCalledWith({ url: `${server}/` });
  expect(h.storage.get(SEEN_KEY)).toEqual(['e1', 'e2']);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });

  await client.handleNotificationClick('jobfill-summary:123');
  expect(h.clearNotification).toHaveBeenLastCalledWith('jobfill-summary:123');
  expect(h.createTab).toHaveBeenLastCalledWith({ url: `${server}/` });
});

it('does not write the seen list back and reads it fresh for the badge after a popup marks events seen', async () => {
  const client = await import('../src/lib/notifications-client');
  h.storage.set(WAITING_KEY, { url: server, generation: 'g1', events: [event()], total: 1 });
  fetchMock.mockResolvedValue(feedResponse(event()));
  // The popup marks the event seen while refresh is about to write its own results.
  h.onRefreshWrite = () => markAllSeen();

  await client.refreshNotifications();

  expect(h.storage.get(SEEN_KEY)).toEqual(['e1']);
  expect(h.setBadge).toHaveBeenLastCalledWith({ text: '' });
});

it('maps every email kind to its suggestion and notification colour, with unsorted suggesting none', () => {
  const expected = [
    ['received', 'applied', 'applied', 'Application received'],
    ['interview', 'interviewing', 'interviewing', 'Interview invitation'],
    ['offer', 'offer', 'offer', 'Job offer'],
    ['rejected', 'rejected', 'rejected', 'Rejection'],
    ['unsorted', null, 'saved', 'New email'],
  ] as const;
  expect(EMAIL_KINDS).toEqual(expected.map(([kind]) => kind));
  expect(NOTIFICATION_KINDS).toEqual(EMAIL_KINDS);
  for (const [kind, suggestion, colour, label] of expected) {
    expect(suggestedStatus({ kind, invited: false }), kind).toBe(suggestion);
    expect(kindStatus(kind), kind).toBe(colour);
    expect(NOTIFICATION_KIND_STATUS[kind], kind).toBe(colour);
    expect(NOTIFICATION_KIND_LABEL[kind], kind).toBe(label);
  }
  for (const raw of [null, undefined, '', 'mystery']) {
    expect(suggestedStatus({ kind: raw, invited: false })).toBeNull();
    expect(suggestedStatus({ kind: raw, invited: true })).toBeNull();
    expect(kindStatus(raw)).toBe('saved');
  }
});

it('never suggests a status, or names a rejection, for an email whose text and invitation disagree', () => {
  const expected = [
    ['received', true, null],
    ['interview', false, 'interviewing'],
    ['offer', false, 'offer'],
    ['rejected', true, null],
    ['unsorted', false, null],
  ] as const;
  expect(EMAIL_KINDS).toEqual(expected.map(([kind]) => kind));
  for (const [kind, disagrees, suggestion] of expected) {
    const email = { kind, invited: true };
    expect(inviteDisagrees(email), kind).toBe(disagrees);
    expect(suggestedStatus(email), kind).toBe(suggestion);
    expect(settledKind(email), kind).toBe(disagrees ? 'unsorted' : kind);
  }
});

it('says probably only for a model answer below 0.75, and keeps it when the feed is read', () => {
  expect([null, 0, 0.62, 0.7499, 0.75, 1].map(isUnsure)).toEqual([false, true, true, true, false, false]);
  expect(notificationHeading({ kind: 'rejected', unsure: true, company: 'Acme' })).toBe('Rejection, probably, from Acme');
  expect(notificationHeading({ kind: 'rejected', unsure: true })).toBe('Rejection, probably');
  expect(notificationHeading({ kind: 'unsorted', unsure: true, company: 'Acme' })).toBe('New email from Acme');
  expect(notificationHeading({ kind: 'received', company: 'Acme' })).toBe('Application received from Acme');
  const unsure = { ...event(), unsure: true };
  expect(notificationFeed.parse({ events: [unsure, event({ id: 'sure' })], total: 2 }).events).toEqual([unsure, event({ id: 'sure' })]);
});

it('validates the feed schema with the same limits and strips unknown keys', () => {
  expect(notificationFeed.safeParse({ events: Array.from({ length: NOTIFICATION_LIMIT }, () => event()), total: 1 }).success).toBe(true);
  expect(notificationFeed.safeParse({ events: Array.from({ length: NOTIFICATION_LIMIT + 1 }, () => event()), total: 1 }).success).toBe(false);
  expect(notificationFeed.safeParse({ events: [event({ company: 'x'.repeat(NOTIFICATION_COMPANY_MAX) })], total: 1 }).success).toBe(true);
  expect(notificationFeed.safeParse({ events: [event({ company: 'x'.repeat(NOTIFICATION_COMPANY_MAX + 1) })], total: 1 }).success).toBe(false);
  expect(notificationFeed.safeParse({ events: [event({ type: 'bogus' })], total: 1 }).success).toBe(false);
  expect(notificationFeed.safeParse({ events: [event()], total: -1 }).success).toBe(false);
  expect(notificationFeed.safeParse({ events: [event()], total: 1, extra: true })).toEqual({
    success: true, data: { events: [event()], total: 1 },
  });
});

it('bounds both lists to the newest 500 ids', () => {
  const old = Array.from({ length: 500 }, (_, index) => `old-${index}`);
  const next = remember(old, ['new']);
  expect(next).toHaveLength(500);
  expect(next[0]).toBe('old-1');
  expect(next.at(-1)).toBe('new');
});
