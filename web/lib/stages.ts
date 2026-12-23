import type { Status } from '@shared/types';

/** Statuses a job lands in when the search is over; its schedule stops needing the owner. */
export const CLOSED_STATUSES: Status[] = ['rejected', 'withdrawn'];

export const isClosed = (s: Status) => CLOSED_STATUSES.includes(s);

/** Days without an answer before a job is worth following up on. */
export const QUIET_DAYS = 14;

/** Days after which an answer has become unlikely. Home folds these jobs away; only the owner ever closes them. */
export const UNLIKELY_DAYS = 30;

/** Where the wait for an answer counts from: the day it was sent, or the latest follow-up done since. */
export const waitingSince = (appliedAt: Date, followedUpAt: Date | null): Date =>
  followedUpAt && followedUpAt > appliedAt ? followedUpAt : appliedAt;

/** Mean days spent in one completed stage, averaged over the spans that ended. */
export interface StageAverage {
  status: Status;
  days: number;
  spans: number;
}

/** "6 hours", "1.4 days", "23 days": short enough for a table cell. */
export function durationLabel(days: number): string {
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  const value = days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  return `${value} ${value === 1 ? 'day' : 'days'}`;
}
