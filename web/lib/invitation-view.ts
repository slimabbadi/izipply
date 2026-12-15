import { formatCalendarDay } from '@shared/calendar-day';
import { dayTimeIn } from './zone';

/**
 * How an interview invitation is shown and what the owner can do with it. Pure and safe for the
 * client: dates are already in the owner's time zone and every visible line is ready to draw.
 */
export type InvitationKind = 'add' | 'update' | 'remove' | 'added';

export interface InvitationView {
  uid: string;
  messageId: string;
  sequence: number;
  kind: InvitationKind;
  /** The invitation's summary, or empty when it carried none. */
  title: string;
  /** The organizer, else the email's sender. */
  who: string;
  /** The invited (or, once added, the scheduled) day and wall-clock time in the owner's zone. */
  day: string;
  time: string;
  /** Day and time together, for the compact line. */
  when: string;
  /** The calendar page on that day. */
  calendarHref: string;
  /** The interview currently on the job's schedule, when one is linked and its time differs. */
  scheduledDay?: string;
  scheduledTime?: string;
  scheduledWhen?: string;
  /** The owner changed or replaced the linked interview since it was added. */
  edited?: boolean;
  /** Add linked an interview the owner had already made, rather than creating one. */
  ownEntry?: boolean;
  /** That pre-existing interview's notes, so a cancellation shows what it is about to remove. */
  notes?: string;
}

export interface InvitationRow {
  uid: string;
  messageId: string;
  sequence: number;
  method: string;
  startsAt: Date | null;
  title: string;
  organizer: string;
  /** When the message arrived, the tie-breaker after SEQUENCE and before the message id. */
  receivedAt: Date;
}

export interface InvitationDecisionRow {
  activityId: string | null;
  appliedStart: Date | null;
  appliedMessageId: string | null;
  appliedSequence: number | null;
  appliedReceivedAt: Date | null;
  dismissedMessageId: string | null;
  dismissedSequence: number | null;
  dismissedReceivedAt: Date | null;
  linkedOwnEntry: boolean;
}

export interface InvitationActivity {
  id: string;
  day: string;
  time: string | null;
  jobId: string;
  notes?: string;
}

interface InvitationKey {
  sequence: number;
  receivedAt: Date;
  messageId: string;
}

/** The newest invitation order: SEQUENCE, then arrival time, then message id. */
export function compareInvitations(a: InvitationKey, b: InvitationKey): number {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  const received = a.receivedAt.getTime() - b.receivedAt.getTime();
  if (received !== 0) return received;
  return a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0;
}

function dayTimeLabel(day: string, time: string, todayYear: string): string {
  const date = formatCalendarDay(day, day.slice(0, 4) === todayYear
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${date}, ${time}`;
}

/**
 * What the owner should see for the current invitation of a job and UID, or null when there is
 * nothing to offer: a new time only in the future and only when it differs from the interview now
 * on the schedule, a cancellation only for an interview added already, and nothing for a dismissed
 * invitation or one the owner deleted. A linked interview the owner edited shows its actual time
 * alongside the invited one, never silently replaced.
 */
export function buildInvitationView(
  row: InvitationRow,
  decision: InvitationDecisionRow | null,
  activity: InvitationActivity | null,
  now: Date,
  zone: string,
): InvitationView | null {
  const today = dayTimeIn(now, zone).day;
  const todayYear = today.slice(0, 4);
  const starts = row.startsAt ? dayTimeIn(row.startsAt, zone) : null;
  const appliedStartWall = decision?.appliedStart ? dayTimeIn(decision.appliedStart, zone) : null;
  const startsMs = row.startsAt?.getTime() ?? null;
  const future = startsMs !== null && startsMs > now.getTime();

  if (decision?.dismissedMessageId && decision.dismissedSequence !== null) {
    const dismissed: InvitationKey = {
      sequence: decision.dismissedSequence,
      receivedAt: decision.dismissedReceivedAt ?? new Date(0),
      messageId: decision.dismissedMessageId,
    };
    if (compareInvitations(row, dismissed) <= 0) return null;
  }

  const linked = decision?.activityId && activity && activity.id === decision.activityId && activity.time !== null
    ? { day: activity.day, time: activity.time, notes: activity.notes ?? '' }
    : null;
  const hasApplied = decision?.appliedMessageId != null && decision.appliedSequence !== null;
  const sameAsApplied = !!decision && hasApplied
    && row.messageId === decision.appliedMessageId && row.sequence === decision.appliedSequence;
  const newerThanApplied = !decision || !hasApplied || compareInvitations(row, {
    sequence: decision.appliedSequence!,
    receivedAt: decision.appliedReceivedAt ?? new Date(0),
    messageId: decision.appliedMessageId!,
  }) > 0;
  const edited = !!linked && !!appliedStartWall
    && (linked.day !== appliedStartWall.day || linked.time !== appliedStartWall.time);

  const view = (
    kind: InvitationKind,
    day: string,
    time: string,
    scheduled = false,
  ): InvitationView => ({
    uid: row.uid,
    messageId: row.messageId,
    sequence: row.sequence,
    kind,
    title: row.title,
    who: row.organizer,
    day,
    time,
    when: dayTimeLabel(day, time, todayYear),
    calendarHref: `/calendar?date=${day}`,
    ...(scheduled && linked ? {
      scheduledDay: linked.day,
      scheduledTime: linked.time,
      scheduledWhen: dayTimeLabel(linked.day, linked.time, todayYear),
      edited,
      ...(decision?.linkedOwnEntry ? { ownEntry: true, notes: linked.notes } : {}),
    } : {}),
  });

  if (!linked) {
    if (row.method === 'CANCEL') return null;
    if (!starts || !future) return null;
    // Deleting the added interview leaves the last applied invitation recorded, so the same
    // invitation (or an older one) never offers again; a newer one starts a fresh offer.
    if (hasApplied && !newerThanApplied) return null;
    return view('add', starts.day, starts.time);
  }

  if (row.method === 'CANCEL') {
    if (hasApplied && !newerThanApplied) return view('added', linked.day, linked.time);
    const invited = starts ?? appliedStartWall;
    const invitedMs = row.startsAt?.getTime() ?? decision?.appliedStart?.getTime() ?? null;
    if (invited && invitedMs !== null && invitedMs > now.getTime()) {
      return view('remove', invited.day, invited.time, true);
    }
    return view('added', linked.day, linked.time);
  }

  // A hand edit after accepting this same invitation must not immediately offer to move it back.
  if (sameAsApplied || (hasApplied && !newerThanApplied)) {
    return view('added', linked.day, linked.time);
  }

  // Compare the newest invitation with the interview's present time, not with the time applied then.
  if (starts && future && (linked.day !== starts.day || linked.time !== starts.time)) {
    return view('update', starts.day, starts.time, true);
  }
  return view('added', linked.day, linked.time);
}
