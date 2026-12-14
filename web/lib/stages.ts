import type { Status } from '@shared/types';

/** Statuses a job lands in when the search is over; its schedule stops needing the owner. */
export const CLOSED_STATUSES: Status[] = ['rejected', 'withdrawn'];

export const isClosed = (s: Status) => CLOSED_STATUSES.includes(s);

/** Days without an answer before a job is worth following up on. */
export const QUIET_DAYS = 14;
