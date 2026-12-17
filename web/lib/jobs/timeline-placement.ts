import { compareStatusEvents } from '@shared/types';
import type { Status } from '@shared/types';
import { dayMoment, dayOf } from '../dates';

export type TimedEvent = { id: string; status: Status; at: Date };
export type AppliedEvent = TimedEvent;

export const sameMoment = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 1000;

/**
 * The applied event the job's own date came from: the event exactly at `from`, or the one old add
 * left at the job's creation time while the job kept the date of its first email. Anything else is
 * history the owner or a later import built, and guessing would move the wrong application.
 */
export function appliedEventToMove(
  job: { createdAt: Date },
  applied: AppliedEvent[],
  from: Date | null,
): AppliedEvent | undefined {
  const exact = from ? applied.filter((event) => event.at.getTime() === from.getTime()) : [];
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const created = applied.filter((event) => sameMoment(event.at, job.createdAt));
  return created.length === 1 ? created[0] : undefined;
}

/**
 * The moment a corrected response event fits: on the owner's day, between the events around it.
 * A day before the previous event or after the next one is out of order and is refused.
 */
export function placeResponse(events: TimedEvent[], targetId: string, day: string, now: Date): Date | undefined {
  const ordered = [...events].sort(compareStatusEvents);
  const index = ordered.findIndex((event) => event.id === targetId);
  if (index < 0) return undefined;
  const prev = ordered[index - 1];
  const next = ordered[index + 1];
  if (prev && dayOf(prev.at) > day) return undefined;
  if (next && dayOf(next.at) < day) return undefined;
  let at = dayMoment(day, now);
  // Two date-only events on one day would land on the same noon; nudge this one past the earlier.
  if (prev && dayOf(prev.at) === day && at <= prev.at) at = new Date(prev.at.getTime() + 1);
  if (next && dayOf(next.at) === day && at >= next.at) at = new Date(next.at.getTime() - 1);
  if (dayOf(at) !== day) return undefined;
  if (prev && at <= prev.at) return undefined;
  if (next && at >= next.at) return undefined;
  return at;
}

/** Same-day neighbours are respected when the application date moves; other days are the owner's call. */
export function placeApplied(events: TimedEvent[], targetId: string, at: Date): Date {
  const ordered = [...events].sort(compareStatusEvents);
  const index = ordered.findIndex((event) => event.id === targetId);
  if (index < 0) return at;
  const prev = ordered[index - 1];
  const next = ordered[index + 1];
  const day = dayOf(at);
  let placed = at;
  if (prev && dayOf(prev.at) === day && placed <= prev.at) placed = new Date(prev.at.getTime() + 1);
  if (next && dayOf(next.at) === day && placed >= next.at) placed = new Date(next.at.getTime() - 1);
  // A neighbour exactly at midnight leaves no room earlier that day; keep the day the owner chose.
  return dayOf(placed) === day ? placed : at;
}
