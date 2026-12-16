import { notificationBody, notificationHeading } from '@shared/notifications';
import type { NotificationEvent } from '@shared/notifications';
import { notificationFeed } from '@shared/notifications-protocol';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { remember } from '@/lib/whats-new';

/** Per-browser switch: 'on' only once the owner turned it on in this browser. */
export const DESKTOP_NOTIFICATIONS_KEY = 'jobfill:desktop-notifications';
/** Hashes of events already seen here, so a second tab or a later fetch never notifies them again. */
export const KNOWN_EVENTS_KEY = 'jobfill:desktop-notifications:known';
const KNOWN_LIMIT = 500;

export function desktopNotificationsSupported(): boolean {
  return typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function';
}

export function desktopNotificationsPermission(): NotificationPermission | 'unsupported' {
  return desktopNotificationsSupported() ? Notification.permission : 'unsupported';
}

/** On only while this browser's switch is on and its permission is still granted. */
export function isDesktopNotificationsOn(): boolean {
  return desktopNotificationsSupported()
    && Notification.permission === 'granted'
    && readStorage('local', DESKTOP_NOTIFICATIONS_KEY) === 'on';
}

/**
 * Asks the browser for notification permission. Call it straight from the switch click so the browser
 * still counts it as the owner's gesture. Turning it on starts the next fetch as a backlog baseline.
 */
export async function enableDesktopNotifications(): Promise<NotificationPermission | 'unsupported' | 'unavailable'> {
  if (!desktopNotificationsSupported()) return 'unsupported';
  const result = await Notification.requestPermission();
  if (result !== 'granted') {
    writeStorage('local', DESKTOP_NOTIFICATIONS_KEY, 'off');
    return result;
  }
  try {
    // Confirms notifications can actually appear: Android Chrome has the API but throws on the constructor.
    new Notification('Desktop notifications are on', {
      body: 'New job mail will show here while izipply is open in a hidden tab.',
      tag: 'jobfill-desktop-enabled',
      icon: '/icon.png',
    });
  } catch {
    writeStorage('local', DESKTOP_NOTIFICATIONS_KEY, 'off');
    return 'unavailable';
  }
  writeStorage('local', DESKTOP_NOTIFICATIONS_KEY, 'on');
  // Emptying the known list makes the first fetch mark what already waits as known, not as news.
  writeStorage('local', KNOWN_EVENTS_KEY, '');
  return 'granted';
}

export function turnOffDesktopNotifications(): void {
  writeStorage('local', DESKTOP_NOTIFICATIONS_KEY, 'off');
}

function readKnown(): string[] | null {
  const raw = readStorage('local', KNOWN_EVENTS_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : null;
  } catch {
    // A damaged list starts over like a first visit, so nothing is notified twice.
    return null;
  }
}

function linkFor(event: NotificationEvent): string {
  return event.jobId ? `/jobs/${encodeURIComponent(event.jobId)}` : '/';
}

function notify(event: NotificationEvent): void {
  if (typeof Notification === 'undefined') return;
  const notification = new Notification(notificationHeading(event), {
    body: notificationBody(event),
    tag: `jobfill-event:${event.id}`,
    icon: '/icon.png',
  });
  const link = linkFor(event);
  notification.onclick = () => {
    window.focus();
    notification.close();
    window.location.assign(link);
  };
}

/**
 * Reads the waiting events for this browser when the switch is on and notifies new ones while the tab
 * is hidden. The first fetch marks what waits as known; the shared list and per-event tag keep several
 * open tabs to one notification.
 */
export async function checkDesktopNotifications({ baseline = false }: { baseline?: boolean } = {}): Promise<void> {
  if (!isDesktopNotificationsOn()) return;
  let response: Response;
  try {
    response = await fetch('/api/notifications', {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return;
  }
  if (!response.ok) return;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return;
  }
  const parsed = notificationFeed.safeParse(body);
  if (!parsed.success) return;
  const events = parsed.data.events;
  const current = events.map((event) => event.id);
  const stored = readKnown();
  if (baseline || stored === null) {
    writeStorage('local', KNOWN_EVENTS_KEY, JSON.stringify(remember(stored ?? [], current, KNOWN_LIMIT)));
    return;
  }
  const known = new Set(stored);
  const fresh = events.filter((event) => !known.has(event.id));
  // Record first so an overlapping check or another tab cannot notify the same event again.
  writeStorage('local', KNOWN_EVENTS_KEY, JSON.stringify(remember(stored, current, KNOWN_LIMIT)));
  if (!fresh.length || document.visibilityState !== 'hidden') return;
  for (const event of fresh) notify(event);
}
