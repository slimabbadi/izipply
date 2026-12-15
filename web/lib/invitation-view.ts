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
}

export interface InvitationRow {
  uid: string;
  messageId: string;
  sequence: number;
  method: string;
  startsAt: Date | null;
  title: string;
  organizer: string;
  state: string;
  activityId: string | null;
  appliedStart: Date | null;
}

export interface InvitationActivity {
  id: string;
  day: string;
  time: string | null;
  jobId: string;
}

function dayTimeLabel(day: string, time: string, todayYear: string): string {
  const date = formatCalendarDay(day, day.slice(0, 4) === todayYear
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${date}, ${time}`;
}

/**
 * What the owner should see for one invitation, or null when there is nothing to offer:
 * a new time only in the future, a cancellation only for an interview added already, and nothing
 * for what the owner deleted. A linked interview the owner edited shows its actual time alongside
 * the invited one, never silently replaced.
 */
export function buildInvitationView(
  row: InvitationRow,
  activity: InvitationActivity | null,
  now: Date,
  zone: string,
): InvitationView | null {
  const today = dayTimeIn(now, zone).day;
  const todayYear = today.slice(0, 4);
  const starts = row.startsAt ? dayTimeIn(row.startsAt, zone) : null;
  const applied = row.appliedStart ? dayTimeIn(row.appliedStart, zone) : null;
  const startsMs = row.startsAt?.getTime() ?? null;
  const appliedMs = row.appliedStart?.getTime() ?? null;
  const future = startsMs !== null && startsMs > now.getTime();
  const linked = row.activityId !== null && activity !== null && activity.id === row.activityId && activity.time !== null
    ? { day: activity.day, time: activity.time }
    : null;

  const view = (
    kind: InvitationKind,
    day: string,
    time: string,
    title = row.title,
    who = row.organizer,
  ): InvitationView => ({
    uid: row.uid,
    messageId: row.messageId,
    sequence: row.sequence,
    kind,
    title,
    who,
    day,
    time,
    when: dayTimeLabel(day, time, todayYear),
    calendarHref: `/calendar?date=${day}`,
  });

  if (appliedMs !== null) {
    // Added through this offer. The owner may since have deleted the interview: never re-offer it
    // for the same invitation; a newer invitation clears appliedStart in the store.
    if (!linked) return null;
    const edited = applied !== null && (linked.day !== applied.day || linked.time !== applied.time);
    if (row.state === 'offered' && row.method !== 'CANCEL' && starts && startsMs !== appliedMs && future) {
      return {
        ...view('update', starts.day, starts.time),
        scheduledDay: linked.day,
        scheduledTime: linked.time,
        scheduledWhen: dayTimeLabel(linked.day, linked.time, todayYear),
        edited,
      };
    }
    if (row.state === 'offered' && row.method === 'CANCEL' && (startsMs ?? appliedMs) > now.getTime()) {
      const invited = starts ?? applied;
      if (invited) {
        return {
          ...view('remove', invited.day, invited.time),
          scheduledDay: linked.day,
          scheduledTime: linked.time,
          scheduledWhen: dayTimeLabel(linked.day, linked.time, todayYear),
          edited,
        };
      }
    }
    return view('added', linked.day, linked.time);
  }

  if (row.state === 'offered' && row.method !== 'CANCEL' && starts && future) {
    return view('add', starts.day, starts.time);
  }
  return null;
}
