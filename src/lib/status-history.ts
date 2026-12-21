import type { Status, StatusEvent } from './types';

/** Only a response from the employer can have an unknown date. */
const UNDATED_STATUSES: ReadonlySet<Status> = new Set(['interviewing', 'offer', 'rejected']);

/**
 * Sanitizes a status history on every write path: keeps `undated: true` only on interviewing,
 * offer or rejected, and only when it is exactly true. The `at` instant is left as stored.
 */
export function cleanStatusHistory(events: readonly { status: Status; at: number; undated?: unknown }[]): StatusEvent[] {
  return events.map((event) => {
    const { undated, ...rest } = event;
    return undated === true && UNDATED_STATUSES.has(event.status) ? { ...rest, undated: true } : rest;
  });
}
