// @vitest-environment jsdom
/* eslint-disable jobfill/no-direct-storage -- the tests seed and read this browser's storage directly to check the switch and known list */
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_NOTIFICATIONS_KEY, KNOWN_EVENTS_KEY, checkDesktopNotifications, desktopNotificationsPermission,
  desktopNotificationsSupported, enableDesktopNotifications, isDesktopNotificationsOn, turnOffDesktopNotifications,
} from '@/lib/browser-notifications';
import { DesktopNotifications } from '@/components/desktop-notifications';
import { LIVE_REFRESH_DELAY_MS, LiveRefresh } from '@/components/live-refresh';
import { click, mount, settle } from './fixtures/dom';

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshMock }) }));

interface Shown {
  title: string;
  options: NotificationOptions;
  close: ReturnType<typeof vi.fn>;
  onclick: (() => void) | null;
}

const shown: Shown[] = [];
const permission = {
  current: 'default' as NotificationPermission,
  request: vi.fn<() => Promise<NotificationPermission>>(),
};

class FakeNotification {
  static get permission() { return permission.current; }
  static requestPermission = permission.request;
  onclick: Shown['onclick'] = null;
  close = vi.fn();
  constructor(title: string, options: NotificationOptions = {}) {
    shown.push({ title, options, close: this.close, onclick: this.onclick });
  }
}

const event = (overrides: Record<string, unknown> = {}) => ({
  id: 'event-1', type: 'reply', kind: 'rejected', company: 'Acme', title: 'Developer', at: 1_700_000_000_000, ...overrides,
});
const feed = (...events: ReturnType<typeof event>[]) =>
  new Response(JSON.stringify({ events, total: events.length }), { headers: { 'content-type': 'application/json' } });
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
};
const fetchMock = vi.fn();

const baseline = (ids: string[] = []) => localStorage.setItem(KNOWN_EVENTS_KEY, JSON.stringify(ids));

beforeEach(() => {
  shown.length = 0;
  localStorage.clear();
  permission.current = 'granted';
  permission.request.mockReset();
  fetchMock.mockReset();
  refreshMock.mockReset();
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('fetch', fetchMock);
  setHidden(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('browser desktop notifications', () => {
  it('is off by default and unsupported when the browser has no Notification API', async () => {
    vi.stubGlobal('Notification', undefined);
    expect(desktopNotificationsSupported()).toBe(false);
    expect(desktopNotificationsPermission()).toBe('unsupported');
    expect(isDesktopNotificationsOn()).toBe(false);
    expect(await enableDesktopNotifications()).toBe('unsupported');
    await checkDesktopNotifications();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for permission only when the owner turns it on, and stays off when refused', async () => {
    permission.current = 'default';
    permission.request.mockResolvedValue('denied');
    expect(await enableDesktopNotifications()).toBe('denied');
    expect(localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY)).toBe('off');
    expect(isDesktopNotificationsOn()).toBe(false);
    expect(permission.request).toHaveBeenCalledOnce();

    permission.request.mockResolvedValue('granted');
    permission.current = 'granted';
    shown.length = 0;
    expect(await enableDesktopNotifications()).toBe('granted');
    expect(localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY)).toBe('on');
    expect(isDesktopNotificationsOn()).toBe(true);
    // One confirmation notification proves this browser can actually show one.
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('Desktop notifications are on');
    // The known list is emptied so the next fetch treats waiting mail as backlog.
    expect(localStorage.getItem(KNOWN_EVENTS_KEY)).toBe('');
    turnOffDesktopNotifications();
    expect(isDesktopNotificationsOn()).toBe(false);
  });

  it('marks a backlog known without notifying and ignores a failed or invalid answer', async () => {
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'on');
    fetchMock.mockResolvedValueOnce(feed(event()));
    await checkDesktopNotifications();

    expect(shown).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(KNOWN_EVENTS_KEY)!)).toEqual(['event-1']);

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await checkDesktopNotifications();
    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 200 }));
    await checkDesktopNotifications();
    fetchMock.mockResolvedValueOnce(Response.json({ events: [{ id: 'bad' }], total: 1 }));
    await checkDesktopNotifications();
    expect(shown).toHaveLength(0);
  });

  it('shows one tagged notification per new event while hidden, once across overlapping checks', async () => {
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'on');
    baseline(['old']);
    const fresh = feed(event({ id: 'new-1' }));
    const resolvers: ((response: Response) => void)[] = [];
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { resolvers.push(resolve); }));

    const first = checkDesktopNotifications();
    const second = checkDesktopNotifications();
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    await act(async () => { resolvers[0]!(fresh); resolvers[1]!(feed(event({ id: 'new-1' }))); });
    await Promise.all([first, second]);

    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('Rejection from Acme');
    expect(shown[0]!.options).toMatchObject({ body: 'Developer', tag: 'jobfill-event:new-1' });
    expect(JSON.parse(localStorage.getItem(KNOWN_EVENTS_KEY)!)).toEqual(['old', 'new-1']);

    // Another check with the same feed does nothing more.
    fetchMock.mockResolvedValue(feed(event({ id: 'new-1' })));
    await checkDesktopNotifications();
    expect(shown).toHaveLength(1);
  });

  it('records events while the tab is visible without notifying them later', async () => {
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'on');
    baseline(['old']);
    setHidden(false);
    fetchMock.mockResolvedValue(feed(event({ id: 'seen-tab' })));
    await checkDesktopNotifications();
    expect(shown).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(KNOWN_EVENTS_KEY)!)).toEqual(['old', 'seen-tab']);

    setHidden(true);
    await checkDesktopNotifications();
    expect(shown).toHaveLength(0);
  });

  it('does not notify when the permission was removed, or the switch is off', async () => {
    baseline([]);
    fetchMock.mockResolvedValue(feed(event()));
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'on');
    permission.current = 'denied';
    await checkDesktopNotifications();
    expect(fetchMock).not.toHaveBeenCalled();

    permission.current = 'granted';
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'off');
    await checkDesktopNotifications();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(shown).toHaveLength(0);
  });

  it('the Settings switch explains blocked and unsupported states and keeps a refused switch off', async () => {
    permission.current = 'denied';
    const blocked = await mount(createElement(DesktopNotifications));
    const blockedInput = blocked.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(blockedInput.checked).toBe(false);
    expect(blocked.container.textContent).toContain('Notifications are blocked for this site');
    expect(blocked.container.textContent).toContain('Leave this off if the extension already notifies you');
    await blocked.unmount();

    vi.stubGlobal('Notification', undefined);
    const unsupported = await mount(createElement(DesktopNotifications));
    expect(unsupported.container.querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(unsupported.container.textContent).toContain('This browser can’t show desktop notifications');
    await unsupported.unmount();

    vi.stubGlobal('Notification', FakeNotification);
    permission.current = 'default';
    permission.request.mockResolvedValue('denied');
    const refused = await mount(createElement(DesktopNotifications));
    const input = refused.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    await click(input);
    await settle();
    expect(input.checked).toBe(false);
    expect(refused.container.textContent).toContain('Notifications are blocked for this site');
    expect(localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY)).toBe('off');
    await refused.unmount();
  });

  it('turning the Settings switch on requests permission and baselines waiting mail', async () => {
    permission.current = 'granted';
    permission.request.mockResolvedValue('granted');
    fetchMock.mockResolvedValue(feed(event()));
    const view = await mount(createElement(DesktopNotifications));
    const input = view.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(input.checked).toBe(false);
    await click(input);
    await settle();
    expect(input.checked).toBe(true);
    expect(permission.request).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({ cache: 'no-store' }));
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('Desktop notifications are on');
    expect(JSON.parse(localStorage.getItem(KNOWN_EVENTS_KEY)!)).toEqual(['event-1']);
    await view.unmount();
  });

  it('keeps the switch off and explains when the browser throws on constructing a notification (Android Chrome)', async () => {
    class ThrowingNotification {
      static get permission() { return permission.current; }
      static requestPermission = permission.request;
      constructor() { throw new TypeError('Illegal constructor'); }
    }
    vi.stubGlobal('Notification', ThrowingNotification);
    permission.current = 'granted';
    permission.request.mockResolvedValue('granted');
    const view = await mount(createElement(DesktopNotifications));
    const input = view.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    await click(input);
    await settle();
    expect(input.checked).toBe(false);
    expect(input.disabled).toBe(true);
    expect(view.container.textContent).toContain('This browser can’t show desktop notifications');
    expect(localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY)).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('checks notifications over the live event path: baseline on load, then new events on a live change', async () => {
    class FakeEventSource {
      static instances: FakeEventSource[] = [];
      onmessage: (() => void) | null = null;
      closed = false;
      constructor(public url: string) { FakeEventSource.instances.push(this); }
      close() { this.closed = true; }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    refreshMock.mockClear();
    localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, 'on');
    const old = event({ id: 'old-1' });
    const fresh = event({ id: 'new-2' });
    fetchMock.mockResolvedValueOnce(feed(old)).mockResolvedValue(feed(old, fresh));

    const view = await mount(createElement(LiveRefresh));
    await settle();
    expect(FakeEventSource.instances[0]!.url).toBe('/api/events');
    // Only the notification shown during this test is the live event, not an enabling confirmation.
    expect(shown).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(KNOWN_EVENTS_KEY)!)).toEqual(['old-1']);

    // A hidden tab still notifies, but waits to refresh until it is visible again.
    await act(async () => { FakeEventSource.instances[0]!.onmessage?.(); });
    await settle();
    expect(refreshMock).not.toHaveBeenCalled();
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('Rejection from Acme');
    expect(shown[0]!.options).toMatchObject({ tag: 'jobfill-event:new-2' });

    setHidden(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await vi.waitFor(() => expect(refreshMock).toHaveBeenCalledOnce(), { timeout: 2_000 });
    await view.unmount();
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
  });

  it('debounces a burst of live events into one refresh, gates hidden events, and clears the timer on unmount', async () => {
    class FakeEventSource {
      static instances: FakeEventSource[] = [];
      onmessage: (() => void) | null = null;
      closed = false;
      constructor(public url: string) { FakeEventSource.instances.push(this); }
      close() { this.closed = true; }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    setHidden(false);
    const view = await mount(createElement(LiveRefresh));
    await settle();
    const source = FakeEventSource.instances[0]!;

    await act(async () => {
      for (let index = 0; index < 5; index += 1) source.onmessage?.();
    });
    await vi.waitFor(() => expect(refreshMock).toHaveBeenCalledOnce(), { timeout: 2_000 });
    expect(refreshMock).toHaveBeenCalledOnce();

    setHidden(true);
    await act(async () => { source.onmessage?.(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, LIVE_REFRESH_DELAY_MS + 25)); });
    expect(refreshMock).toHaveBeenCalledOnce();

    setHidden(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await vi.waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(2), { timeout: 2_000 });
    expect(refreshMock).toHaveBeenCalledTimes(2);

    await act(async () => { source.onmessage?.(); });
    await view.unmount();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, LIVE_REFRESH_DELAY_MS + 25)); });
    expect(refreshMock).toHaveBeenCalledTimes(2);
    expect(source.closed).toBe(true);
  });
});
