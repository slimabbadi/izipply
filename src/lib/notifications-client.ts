import { browser } from 'wxt/browser';
import { notificationFeed } from './notifications-protocol';
import {
  notificationBody, notificationHeading, notificationSummary, notificationSummaryHeading,
} from './notifications';
import type { NotificationEvent, NotificationFeed } from './notifications';
import { getSettings } from './store';
import { getSyncStatus, readState, serverLink } from './sync-status';
import { VERSION_HEADER } from './version';
import {
  NOTIFIED_KEY, SEEN_KEY, WAITING_KEY, clearNotificationStorage, readList, readWaitingNotifications,
  remember, setBadge,
} from './notifications-state';

const REQUEST_TIMEOUT = 15_000;
const SINGLE_PREFIX = 'jobfill-event:';
const SUMMARY_PREFIX = 'jobfill-summary:';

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

interface Permissions {
  contains?: (details: { permissions: string[] }) => Promise<boolean> | boolean;
  onAdded?: { addListener: (listener: () => void) => void };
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

/** Stops any answer still on its way and empties everything tied to the old connection. */
export async function resetNotifications(): Promise<void> {
  resetEpoch++;
  for (const controller of activeFetches) controller.abort();
  activeFetches.clear();
  await serial(clearNotificationStorage);
}

type FetchFeedResult =
  | { kind: 'unchanged' }
  | { kind: 'feed'; feed: NotificationFeed; serverVersion?: string; etag?: string };

async function fetchNotifications(url: string, token: string, etag?: string): Promise<FetchFeedResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  activeFetches.add(controller);
  try {
    let response: Response;
    try {
      response = await fetch(new URL('/api/notifications', url), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      return null;
    }
    if (response.status === 304) return { kind: 'unchanged' };
    // A server from before notifications has no such endpoint: no events, silently.
    if (response.status === 404) return { kind: 'feed', feed: { events: [], total: 0 } };
    if (!response.ok) return null;
    // eslint-disable-next-line jobfill/no-swallowed-rejection -- a body that is not JSON is "no reply" and fails the schema below
    const body: unknown = await response.json().catch(() => undefined);
    const parsed = notificationFeed.safeParse(body);
    if (!parsed.success) return null;
    return {
      kind: 'feed',
      feed: parsed.data,
      serverVersion: response.headers.get(VERSION_HEADER) ?? undefined,
      etag: response.headers.get('etag') ?? undefined,
    };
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
      await Promise.resolve(api.create(`${SINGLE_PREFIX}${event.id}`, options(
        notificationHeading(event), notificationBody(event),
      )));
      return;
    }
    await Promise.resolve(api.create(`${SUMMARY_PREFIX}${Date.now()}`, options(
      notificationSummaryHeading(events.length), notificationSummary(events),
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
    const stored = await readWaitingNotifications();
    if (stored && stored.url !== snapshot.url) {
      await resetNotifications();
      epoch = resetEpoch;
    }

    const priorEtag = stored && stored.url === snapshot.url && stored.generation === snapshot.generation ? stored.etag : undefined;
    const fetched = await fetchNotifications(snapshot.url, snapshot.token, priorEtag);
    if (!fetched || fetched.kind === 'unchanged') return;
    const { feed, serverVersion, etag } = fetched;

    await serial(async () => {
      if (epoch !== resetEpoch) return;
      const current = await readState();
      if (!current?.token || current.url !== snapshot.url || current.token !== snapshot.token || current.generation !== snapshot.generation) {
        return;
      }
      const notified = await readList(NOTIFIED_KEY);
      const ids = feed.events.map((event) => event.id);
      // A null list means the first fetch after connecting or turning the switch on: mark it known.
      const fresh = notified === null ? [] : feed.events.filter((event) => !notified.includes(event.id));
      const nextNotified = remember(notified ?? [], ids);
      // The seen list belongs to the popup; never write it back from a snapshot taken before it changed.
      await browser.storage.local.set({
        [WAITING_KEY]: {
          url: snapshot.url, generation: snapshot.generation, events: feed.events, total: feed.total,
          ...(serverVersion ? { serverVersion } : {}),
          ...(etag ? { etag } : {}),
        },
        [NOTIFIED_KEY]: nextNotified,
      });
      const seen = new Set((await readList(SEEN_KEY)) ?? []);
      setBadge(feed.events.filter((event) => !seen.has(event.id)).length);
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
  const waiting = await readWaitingNotifications();
  const event = eventId ? waiting?.events.find((item) => item.id === eventId) : undefined;
  const seen = (await readList(SEEN_KEY)) ?? [];
  const nextSeen = eventId ? remember(seen, [eventId]) : remember(seen, waiting?.events.map((item) => item.id) ?? []);
  await browser.storage.local.set({ [SEEN_KEY]: nextSeen });
  const seenSet = new Set(nextSeen);
  setBadge(waiting ? waiting.events.filter((item) => !seenSet.has(item.id)).length : 0);
  const link = serverLink(status, event?.jobId ? `/jobs/${encodeURIComponent(event.jobId)}` : '/');
  if (link) await browser.tabs.create({ url: link });
}

let clicksWatched = false;

/** Listens for clicks on the owner's desktop notifications, once the optional permission is granted. */
export function watchNotificationClicks(): void {
  if (clicksWatched) return;
  const api = notificationsApi();
  if (!api?.onClicked?.addListener) return;
  clicksWatched = true;
  api.onClicked.addListener((id) => {
    handleNotificationClick(id).catch((error) => console.error('izipply: could not open a notification:', error));
  });
}

// The notifications API only appears once the optional permission is granted, so watch for that too.
const permissions = (browser as unknown as { permissions?: Permissions }).permissions;
permissions?.onAdded?.addListener(() => watchNotificationClicks());
