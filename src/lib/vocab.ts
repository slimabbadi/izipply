/**
 * The words both halves of izipply use for the same thing, defined once. The web app and the extension
 * import them, so one name is never typed twice. tests/vocab.test.ts keeps the old names out of both.
 */
export { STAGES, stageLabel } from './stages';
export { STATUS_LABEL } from './types';

/** Navigation and page names. The extension has Profile, Saved answers and Tools; the web app has the rest. */
export const NAV_HOME = 'Home';
export const NAV_JOBS = 'Jobs';
export const NAV_CALENDAR = 'Calendar';
export const NAV_ADD_JOB = 'Add job';
export const NAV_ANALYTICS = 'Analytics';
export const NAV_DESK = 'Scout';
export const NAV_DESK_V2 = 'Scout v2';
export const NAV_SETTINGS = 'Settings';
export const NAV_TRASH = 'Trash';
export const NAV_PROFILE = 'Profile';
export const NAV_ANSWERS = 'Saved answers';
export const NAV_TOOLS = 'Tools';

/** Sidebar group labels. The extension uses Daily and Tools; the web app adds Review and Workspace. */
export const NAV_GROUP_DAILY = 'Daily';
export const NAV_GROUP_REVIEW = 'Review';
export const NAV_GROUP_WORKSPACE = 'Workspace';
export const NAV_GROUP_TOOLS = 'Tools';

/** How well the resume matches a posting's keywords. */
export const RESUME_FIT = 'Resume fit';

/** What a link to the same job or board on the server says. */
export const OPEN_IN_IZIPPLY = 'Open in izipply';
export const OPEN_BOARD_IN_IZIPPLY = 'Open board in izipply';

// The words for "is the browser extension talking to the server", shared by both halves. The extension's sync pill
// and the web app's Browser extension row read from here, so one state is never worded two ways.

/** The web row's name for the other half. */
export const CONNECTION_EXTENSION = 'Browser extension';
export const CONNECTION_CONNECTED = 'Connected';
export const connectionWaiting = (count: number) => `${count} waiting`;
export const CONNECTION_UNREACHABLE = 'Can’t reach server';
/** A sync error that isn't the server being out of reach, such as a token the server refused. */
export const CONNECTION_PROBLEM = 'Sync problem';
export const CONNECTION_OFF = 'Off';
export const CONNECTION_NEVER = 'No browser connected yet';
export const CONNECTION_CONNECT = 'Connect a browser';
export const connectionLastSync = (when: string) => `Last sync ${when}`;

export const FILL_COPY = {
  button: 'Fill this application',
  hint: 'izipply fills it from your saved details',
} as const;

/** Where the web app's Settings explains how to pair a browser. */
export const CONNECT_PATH = '/settings?tab=connection#devices-h';
/** Where the web app's Settings connects Gmail. */
export const GMAIL_PATH = '/settings?tab=connection#gmail-h';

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
