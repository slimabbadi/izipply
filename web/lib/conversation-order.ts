import type { Status } from '@shared/types';
import { clockTime, dayOf } from './dates';

/** An interview counts as past an hour after it starts, because the schedule only stores the start. */
const INTERVIEW_LASTS = 60 * 60_000;

interface Plan {
  jobId: string;
  kind: string;
  /** A calendar day and a clock time, both in the owner's time zone. */
  day: string;
  time: string | null;
}

/** Sorts as text. A date without a time lasts until its day is over. */
const moment = ({ day, time }: Pick<Plan, 'day' | 'time'>) => `${day} ${time ?? '24:00'}`;
const soonest = (a: Plan, b: Plan) => moment(a).localeCompare(moment(b));

/**
 * The jobs in conversation in the order they need the owner: whatever has a date coming, soonest first; offers
 * without one; interviews that have been and wait for an outcome, latest first; then jobs without a date. Inside a
 * group without dates the given order stays. Only an offer's own deadline counts, any other deadline is Due soon's.
 */
export function nextFirst<J extends { id: string; status: Status }, P extends Plan>(jobs: J[], plans: P[], now: Date) {
  const start = new Date(now.getTime() - INTERVIEW_LASTS);
  const cutoff = `${dayOf(start)} ${clockTime(start)}`;
  const isPast = (plan: P) => (plan.kind === 'interview' ? moment(plan) < cutoff : plan.day < dayOf(now));

  const rows = jobs.map((job) => {
    const offer = job.status === 'offer';
    const own = plans.filter((plan) => plan.jobId === job.id && (plan.kind === 'interview' || (offer && plan.kind === 'deadline'))).sort(soonest);
    const coming = own.find((plan) => !isPast(plan));
    if (coming) return { job, next: coming, over: false, group: 0 };
    // An offer still has to be decided on, so an interview from before it doesn't speak for it.
    const past = own.findLast((plan) => plan.kind === (offer ? 'deadline' : 'interview'));
    return { job, next: past, over: !!past, group: offer ? 1 : past ? 2 : 3 };
  });
  return rows.sort((a, b) => {
    if (a.group !== b.group) return a.group - b.group;
    if (a.next && b.next) return a.group === 0 ? soonest(a.next, b.next) : soonest(b.next, a.next);
    // A deadline that has passed comes before the offers that never had one.
    return Number(!!b.next) - Number(!!a.next);
  });
}
