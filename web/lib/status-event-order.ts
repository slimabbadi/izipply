import { asc, desc, sql } from 'drizzle-orm';
import type { AnyColumn, SQL } from 'drizzle-orm';
import { STATUS_EVENT_RANK } from '@shared/types';
import { statusEvents } from './db/schema';

const RANK_CASE = Object.entries(STATUS_EVENT_RANK)
  .map(([status, rank]) => `when '${status}' then ${rank}`)
  .join(' ');

/** SQL rank of a status column, generated from the same STATUS_EVENT_RANK as compareStatusEvents. */
export function statusEventRank(column: SQL | AnyColumn): SQL {
  return sql`case ${column} ${sql.raw(RANK_CASE)} end`;
}

/** Oldest-first or newest-first status event order: instant, lifecycle rank, id. */
export function statusEventOrder(direction: 'asc' | 'desc' = 'asc') {
  return direction === 'asc'
    ? [asc(statusEvents.at), asc(statusEventRank(statusEvents.status)), asc(statusEvents.id)]
    : [desc(statusEvents.at), desc(statusEventRank(statusEvents.status)), desc(statusEvents.id)];
}
