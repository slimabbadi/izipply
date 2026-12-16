import type { Status } from '@shared/types';

/** Statuses a job lands in when the search is over; its schedule stops needing the owner. */
export const CLOSED_STATUSES: Status[] = ['rejected', 'withdrawn'];

export const isClosed = (s: Status) => CLOSED_STATUSES.includes(s);

/** Days without an answer before a job is worth following up on. */
export const QUIET_DAYS = 14;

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

/** Which Today list a job belongs in. A new reply keeps a job on Today when its stage would not. */
export function todayGroup(job: { status: Status; appliedAt: number | null; noResponseAt?: number | null; newReplies: number }) {
  if (job.status === 'applied' && job.appliedAt !== null && job.noResponseAt == null) return 'waiting';
  if (job.status === 'interviewing' || job.status === 'offer') return 'talking';
  if (job.status === 'saved' || job.status === 'filled') return 'unsent';
  return job.newReplies > 0 ? 'replied' : null;
}
