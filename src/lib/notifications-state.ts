import { browser } from 'wxt/browser';
import { logFailure } from './tasks';
import { NOTIFICATION_KINDS, NOTIFICATION_TYPES } from './notifications';
import type { NotificationEvent } from './notifications';

export const WAITING_KEY = 'waitingNotifications';
export const SEEN_KEY = 'notificationSeen';
export const NOTIFIED_KEY = 'notificationNotified';
export const NOTIFICATION_LIST_LIMIT = 500;

export interface WaitingNotifications {
  /** The server address the events came from. */
  url: string;
  generation: string;
  events: NotificationEvent[];
  total: number;
  /** The release the server runs. Absent from servers before it was sent. */
  serverVersion?: string;
  /** The strong ETag returned by `/api/notifications`, so unchanged polls get 304 without rewriting storage. */
  etag?: string;
}

function isEvent(value: unknown): value is NotificationEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return typeof event.id === 'string' && event.id !== ''
    && typeof event.type === 'string' && (NOTIFICATION_TYPES as readonly string[]).includes(event.type)
    && typeof event.kind === 'string' && (NOTIFICATION_KINDS as readonly string[]).includes(event.kind)
    && typeof event.at === 'number'
    && (event.company === undefined || typeof event.company === 'string')
    && (event.title === undefined || typeof event.title === 'string')
    && (event.jobId === undefined || typeof event.jobId === 'string');
}

export function parseWaiting(raw: unknown): WaitingNotifications | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Record<string, unknown>;
  if (typeof value.url !== 'string' || typeof value.generation !== 'string') return undefined;
  if (!Array.isArray(value.events) || typeof value.total !== 'number') return undefined;
  const events = value.events.filter(isEvent);
  if (events.length !== value.events.length) return undefined;
  return {
    url: value.url, generation: value.generation, events, total: value.total,
    ...(typeof value.serverVersion === 'string' && { serverVersion: value.serverVersion }),
    ...(typeof value.etag === 'string' && { etag: value.etag }),
  };
}

export function parseList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter((item): item is string => typeof item === 'string');
}

/** Adds ids to a list, newest last, without duplicates, dropping the oldest past the limit. */
export function remember(known: readonly string[], ids: readonly string[], limit = NOTIFICATION_LIST_LIMIT): string[] {
  const added = new Set(ids);
  const next = [...known.filter((id) => !added.has(id)), ...added];
  return next.slice(Math.max(0, next.length - limit));
}

export async function readWaitingNotifications(): Promise<WaitingNotifications | undefined> {
  const stored = await browser.storage.local.get(WAITING_KEY);
  return parseWaiting(stored[WAITING_KEY]);
}

export async function readList(key: string): Promise<string[] | null> {
  const stored = await browser.storage.local.get(key);
  return parseList(stored[key]);
}

interface BadgeAction {
  setBadgeText?: (details: { text: string }) => Promise<void> | void;
}

function badgeAction(): BadgeAction | undefined {
  const api = browser as unknown as { action?: BadgeAction; browserAction?: BadgeAction };
  return api.action ?? api.browserAction;
}

/** Sets the toolbar badge to the unseen count; an empty string removes it. */
export function setBadge(count: number): void {
  const action = badgeAction();
  if (!action?.setBadgeText) return;
  try {
    const result = action.setBadgeText({ text: count > 0 ? String(count) : '' });
    if (result && typeof result.then === 'function') result.catch(logFailure('updating the toolbar badge'));
  } catch (error) {
    console.error('izipply: could not update the toolbar badge:', error);
  }
}

/** Opening the popup or the side panel marks everything waiting as seen and clears the badge. */
export async function markAllSeen(): Promise<void> {
  const waiting = await readWaitingNotifications();
  const seen = (await readList(SEEN_KEY)) ?? [];
  const next = remember(seen, waiting?.events.map((event) => event.id) ?? []);
  await browser.storage.local.set({ [SEEN_KEY]: next });
  setBadge(0);
}

/** The next fetch marks what is already waiting as known instead of notifying it. */
export async function clearNotifiedList(): Promise<void> {
  await browser.storage.local.set({ [NOTIFIED_KEY]: null });
}

export async function clearNotificationStorage(): Promise<void> {
  const local = browser.storage.local as typeof browser.storage.local & {
    remove?: (keys: string[]) => Promise<void> | void;
  };
  if (typeof local.remove === 'function') {
    await Promise.resolve(local.remove([WAITING_KEY, SEEN_KEY, NOTIFIED_KEY]));
  } else {
    await browser.storage.local.set({ [WAITING_KEY]: null, [SEEN_KEY]: [], [NOTIFIED_KEY]: null });
  }
  setBadge(0);
}
