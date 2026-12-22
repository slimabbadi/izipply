import { calendarDay } from './calendar-day';
import { isSent } from './types';
import type { Application } from './types';

const DAY = 86_400_000;

/** Monday 00:00 local time of the week containing `now`. */
export function startOfWeek(now = new Date()): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = (d.getDay() + 6) % 7;
  return d.getTime() - offset * DAY;
}

export function startOfDay(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

export function sentSince(apps: Application[], since: number): number {
  return apps.filter((a) => a.appliedAt != null && a.appliedAt >= since).length;
}

/** Applications sent on the same local calendar day as `now`, newest first. */
export function sentToday(apps: Application[], now = new Date()): Application[] {
  const today = startOfDay(now);
  return apps
    .filter((app) => app.appliedAt != null && startOfDay(new Date(app.appliedAt)) === today)
    .sort((a, b) => b.appliedAt! - a.appliedAt!);
}

/** Local calendar days from `t` to `now`. Rounded, because the day the clocks change has 23 or 25 hours. */
const daysSince = (t: number, now: number) => Math.round((startOfDay(new Date(now)) - startOfDay(new Date(t))) / DAY);

/** "today", "yesterday" or "12 days ago", however long it has been. A day still to come is named by its date. */
export function daysAgo(t: number, now = Date.now()): string {
  const days = daysSince(t, now);
  return days < 0 ? shortDate(t) : days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

export function relativeDay(t: number, now = Date.now()): string {
  const days = daysSince(t, now);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(t).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: days > 300 ? 'numeric' : undefined });
}

/** "20 Nov 2026": the same day format as the web app. */
export const shortDate = (t: number) =>
  new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const isStale = (lastBackupAt: number | undefined, days = 7) => !lastBackupAt || Date.now() - lastBackupAt > days * DAY;

export interface Streak {
  /** Consecutive local calendar days with an application sent, ending today or yesterday. */
  days: number;
  /** False when today has none yet, so the streak still counts up to yesterday. */
  extendedToday: boolean;
}

const localDay = (at: number) => {
  const d = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayNumber = (day: string) => Math.round(calendarDay(day).getTime() / DAY);

type StreakJob = Pick<Application, 'status' | 'appliedAt'> & { deletedAt?: number | null };

/**
 * Applications sent on consecutive local calendar days, ending today or, when today has none yet,
 * yesterday. Only live jobs that are actually sent count. Day arithmetic runs through `calendarDay`,
 * so a daylight-saving change does not move a day.
 */
export function applicationStreak(apps: readonly StreakJob[], now = new Date()): Streak {
  const today = dayNumber(localDay(now.getTime()));
  const days = new Set<number>();
  for (const app of apps) {
    if (app.deletedAt != null || !isSent(app.status) || app.appliedAt == null) continue;
    const day = dayNumber(localDay(app.appliedAt));
    if (day <= today) days.add(day);
  }
  const extendedToday = days.has(today);
  let day = extendedToday ? today : today - 1;
  if (!days.has(day)) return { days: 0, extendedToday: false };
  let count = 0;
  while (days.has(day)) {
    count++;
    day--;
  }
  return { days: count, extendedToday };
}

/** The streak in words, or an empty string when there is none to show. */
export function streakText({ days, extendedToday }: Streak): string {
  if (days <= 0) return '';
  const count = `${days} ${days === 1 ? 'day' : 'days'}`;
  return extendedToday ? `${count} in a row` : `${count}, send one today to keep it`;
}
