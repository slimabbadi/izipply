import type { Status } from '@shared/types';

/** Statuses a job lands in when the search is over; its schedule stops needing the owner. */
export const CLOSED_STATUSES: Status[] = ['rejected', 'withdrawn'];

export const isClosed = (s: Status) => CLOSED_STATUSES.includes(s);

/** Days without an answer before a job is worth following up on. */
export const QUIET_DAYS = 14;

/** Which Today list a job belongs in. A new reply keeps a job on Today when its stage would not. */
export function todayGroup(job: { status: Status; appliedAt: number | null; noResponseAt?: number | null; newReplies: number }) {
  if (job.status === 'applied' && job.appliedAt !== null && job.noResponseAt == null) return 'waiting';
  if (job.status === 'interviewing' || job.status === 'offer') return 'talking';
  if (job.status === 'saved' || job.status === 'filled') return 'unsent';
  return job.newReplies > 0 ? 'replied' : null;
}
