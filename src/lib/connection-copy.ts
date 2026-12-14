// The words for "is the browser extension talking to the server", shared by both halves. The extension's sync pill
// and the web app's Browser extension row read from here, so one state is never worded two ways. A shared
// vocabulary module is planned; when it lands on master, move these strings into it.

export const CONNECTION_COPY = {
  /** The web row's name for the other half, and the extension pill's accessible name. */
  extension: 'Browser extension',
  connected: 'Connected',
  waiting: (count: number) => `${count} waiting`,
  unreachable: 'Can’t reach server',
  /** A sync error that isn't the server being out of reach, such as a token the server refused. */
  problem: 'Sync problem',
  off: 'Off',
  never: 'No browser connected yet',
  connect: 'Connect a browser',
  lastSync: (when: string) => `Last sync ${when}`,
} as const;

export const FILL_COPY = {
  button: 'Fill this application',
  hint: 'izipply fills it from your saved details',
} as const;

/** Where the web app's Settings explains how to pair a browser. */
export const CONNECT_PATH = '/settings#devices-h';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago, to the minute for the first hour: "just now", "2 min ago", "3 h ago", "5 days ago". Both halves
 * phrase a last sync with this, so "2 min ago" means the same thing wherever it appears.
 */
export function timeSince(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** The extension syncs every five minutes while its browser is open, so a day of silence means it is closed or cut off. */
export const STALE_AFTER = DAY;

export type BrowserLink = 'never' | 'recent' | 'stale';

/** The web row's state, from the newest time any sync token was used. */
export function browserLink(lastUsedAt: number | null | undefined, now: number): BrowserLink {
  if (lastUsedAt == null) return 'never';
  return now - lastUsedAt > STALE_AFTER ? 'stale' : 'recent';
}
