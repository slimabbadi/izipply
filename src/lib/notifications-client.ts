import { browser } from 'wxt/browser';
import { notificationFeed } from './notifications-protocol';
import { NOTIFICATION_KIND_LABEL } from './notifications';
import type { NotificationEvent, NotificationFeed } from './notifications';
import { getSettings } from './store';
import { getSyncStatus, readState, serverLink } from './sync-status';

const REQUEST_TIMEOUT = 15_000;
const SINGLE_PREFIX = 'jobfill-event:';
const SUMMARY_PREFIX = 'jobfill-summary:';
const WAITING_KEY = 'waitingNotifications';
const SEEN_KEY = 'notificationSeen';
const NOTIFIED_KEY = 'notificationNotified';
const LIMIT = 500;

interface NotificationOptions {
  type: 'basic';
  iconUrl: string;
  title: string;
  message: string;
}

interface ExtensionNotifications {
  create: (id: string, options: NotificationOptions) => Promise<string> | void;
  clear?: (id: string) => Promise<boolean> | void;
  onClicked?: { addListener: (listener: (id: string) => void) => void };
}

interface BadgeAction {
  setBadgeText?: (details: { text: string }) => Promise<void> | void;
}

interface Permissions {
  contains?: (details: { permissions: string[] }) => Promise<boolean> | boolean;
}

function notificationsApi(): ExtensionNotifications | undefined {
  return (browser as unknown as { notifications?: ExtensionNotifications }).notifications;
}

async function notificationPermissionGranted(): Promise<boolean> {
  const permissions = (browser as unknown as { permissions?: Permissions }).permissions;
  // Without the permissions API there is nothing to ask; tests and unusual builds rely on create alone.
  if (!permissions?.contains) return true;
  try {
    return await permissions.contains({ permissions: ['notifications'] });
  } catch (error) {
    console.error('izipply: could not check the notification permission:', error);
    return false;
  }
}

function setBadge(count: number): void {
  const api = browser as unknown as { action?: BadgeAction; browserAction?: BadgeAction };
  const action = api.action ?? api.browserAction;
  if (!action?.setBadgeText) return;
  try {
    const result = action.setBadgeText({ text: count > 0 ? String(count) : '' });
    if (result && typeof result.then === 'function') result.catch((error) => console.error('izipply: could not update the toolbar badge:', error));
  } catch (error) {
    console.error('izipply: could not update the toolbar badge:', error);
  }
}

function remember(known: readonly string[], ids: readonly string[]): string[] {
  const added = new Set(ids);
  const next = [...known.filter((id) => !added.has(id)), ...added];
  return next.slice(Math.max(0, next.length - LIMIT));
}

async function readList(key: string): Promise<string[] | null> {
  const raw = (await browser.storage.local.get(key))[key];
  if (!Array.isArray(raw)) return null;
  return raw.filter((item): item is string => typeof item === 'string');
}

interface StoredFeed {
  url: string;
  generation: string;
  events: NotificationEvent[];
  total: number;
}

async function readWaiting(): Promise<StoredFeed | undefined> {
  const raw = (await browser.storage.local.get(WAITING_KEY))[WAITING_KEY] as StoredFeed | null | undefined;
  return raw && typeof raw === 'object' && Array.isArray(raw.events) ? raw : undefined;
}

// One background instance writes waiting events and the notified list together. Network waits stay outside this lock.
let writes = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = writes.then(work);
  // The caller gets `result` and its failure. This tail only keeps the queue moving after one.
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- the rejection is delivered through `result`
  writes = result.then(() => undefined, () => undefined);
  return result;
}

let resetEpoch = 0;
const activeFetches = new Set<AbortController>();

async function clearStored(): Promise<void> {
  const local = browser.storage.local as typeof browser.storage.local & { remove?: (keys: string[]) => Promise<void> | void };
  if (typeof local.remove === 'function') await Promise.resolve(local.remove([WAITING_KEY, SEEN_KEY, NOTIFIED_KEY]));
  else await browser.storage.local.set({ [WAITING_KEY]: null, [SEEN_KEY]: [], [NOTIFIED_KEY]: null });
  setBadge(0);
}

/** Stops any answer still on its way and empties everything tied to the old connection. */
export async function resetNotifications(): Promise<void> {
  resetEpoch++;
  for (const controller of activeFetches) controller.abort();
  activeFetches.clear();
  await serial(clearStored);
}

async function fetchNotifications(url: string, token: string): Promise<NotificationFeed | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  activeFetches.add(controller);
  try {
    let response: Response;
    try {
      response = await fetch(new URL('/api/notifications', url), {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      return null;
    }
    // A server from before notifications has no such endpoint: no events, silently.
    if (response.status === 404) return { events: [], total: 0 };
    if (!response.ok) return null;
    // eslint-disable-next-line jobfill/no-swallowed-rejection -- a body that is not JSON is "no reply" and fails the schema below
    const body: unknown = await response.json().catch(() => undefined);
    const parsed = notificationFeed.safeParse(body);
    return parsed.success ? parsed.data : null;
  } finally {
    clearTimeout(timer);
    activeFetches.delete(controller);
  }
}

async function showNotifications(events: NotificationEvent[]): Promise<void> {
  const api = notificationsApi();
  if (!api?.create) return;
  const options = (title: string, message: string) => ({
    type: 'basic' as const, iconUrl: browser.runtime.getURL('/icon/128.png'), title, message,
  });
  try {
    if (events.length === 1) {
      const event = events[0]!;
      const label = NOTIFICATION_KIND_LABEL[event.kind];
      const title = event.company ? `${label} from ${event.company}` : label;
      await Promise.resolve(api.create(`${SINGLE_PREFIX}${event.id}`, options(title, event.title || event.company || '')));
      return;
    }
    const replies = events.filter((event) => event.type === 'reply').length;
    const found = events.length - replies;
    const parts = [
      replies ? `${replies} ${replies === 1 ? 'reply' : 'replies'} to check` : '',
      found ? `${found} ${found === 1 ? 'application' : 'applications'} found in your email` : '',
    ].filter(Boolean);
    await Promise.resolve(api.create(`${SUMMARY_PREFIX}${Date.now()}`, options(
      events.length === 1 ? 'New job mail' : `${events.length} new job emails`,
      `${parts.join(' and ')}.`,
    )));
  } catch (error) {
    console.warn('izipply: could not show a desktop notification:', error);
  }
}

/**
 * Fetches the events waiting for the owner, stores them for the popup and badge, and shows desktop
 * notifications for events not yet known when the owner turned them on. Never throws into job sync.
 */
export async function refreshNotifications(): Promise<void> {
  let epoch = resetEpoch;
  try {
    const state = await readState();
    if (!state?.token || !state.url) return;
    const snapshot = { url: state.url, token: state.token, generation: state.generation };
    const stored = await readWaiting();
    if (stored && stored.url !== snapshot.url) {
      await resetNotifications();
      epoch = resetEpoch;
    }

    const feed = await fetchNotifications(snapshot.url, snapshot.token);
    if (!feed) return;

    await serial(async () => {
      if (epoch !== resetEpoch) return;
      const current = await readState();
      if (!current?.token || current.url !== snapshot.url || current.token !== snapshot.token || current.generation !== snapshot.generation) {
        return;
      }
      const notified = await readList(NOTIFIED_KEY);
      const seen = (await readList(SEEN_KEY)) ?? [];
      const ids = feed.events.map((event) => event.id);
      // A null list means the first fetch after connecting or turning the switch on: mark it known.
      const fresh = notified === null ? [] : feed.events.filter((event) => !notified.includes(event.id));
      const nextNotified = remember(notified ?? [], ids);
      await browser.storage.local.set({
        [WAITING_KEY]: { url: snapshot.url, generation: snapshot.generation, events: feed.events, total: feed.total },
        [SEEN_KEY]: seen,
        [NOTIFIED_KEY]: nextNotified,
      });
      const seenSet = new Set(seen);
      setBadge(feed.events.filter((event) => !seenSet.has(event.id)).length);
      if (!fresh.length) return;
      const settings = await getSettings();
      if (settings.desktopNotifications && (await notificationPermissionGranted())) await showNotifications(fresh);
    });
  } catch (error) {
    console.error('izipply: could not check for new mail:', error);
  }
}

async function clearNotification(id: string): Promise<void> {
  const clear = notificationsApi()?.clear;
  if (!clear) return;
  try {
    await Promise.resolve(clear(id));
  } catch (error) {
    console.warn('izipply: could not clear a desktop notification:', error);
  }
}

/** Clicking a notification opens its job (or Today), clears it and marks it seen. */
export async function handleNotificationClick(id: string): Promise<void> {
  await clearNotification(id);
  const eventId = id.startsWith(SINGLE_PREFIX) ? id.slice(SINGLE_PREFIX.length) : null;
  if (!eventId && !id.startsWith(SUMMARY_PREFIX)) return;
  const status = await getSyncStatus();
  const waiting = await readWaiting();
  const event = eventId ? waiting?.events.find((item) => item.id === eventId) : undefined;
  const seen = (await readList(SEEN_KEY)) ?? [];
  const nextSeen = eventId ? remember(seen, [eventId]) : remember(seen, waiting?.events.map((item) => item.id) ?? []);
  await browser.storage.local.set({ [SEEN_KEY]: nextSeen });
  const seenSet = new Set(nextSeen);
  setBadge(waiting ? waiting.events.filter((item) => !seenSet.has(item.id)).length : 0);
  const link = serverLink(status, event?.jobId ? `/jobs/${encodeURIComponent(event.jobId)}` : '/');
  if (link) await browser.tabs.create({ url: link });
}

/** Listens for clicks on the owner's desktop notifications. */
export function watchNotificationClicks(): void {
  notificationsApi()?.onClicked?.addListener((id) => {
    handleNotificationClick(id).catch((error) => console.error('izipply: could not open a notification:', error));
  });
}
