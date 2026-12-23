import type { Status } from '@shared/types';
import { formatCalendarDay } from '@shared/calendar-day';
import styles from './answer-trail.module.css';

/** What an answer is called where it stands for the event, not for the job's column on the board. */
export const ANSWER_LABEL: Record<Status, string> = {
  saved: 'Saved', filled: 'Filled', applied: 'Applied', interviewing: 'Interview', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn',
};

const Day = ({ day }: { day: string | null }) => (
  day ? <time dateTime={day}>{formatCalendarDay(day, { day: 'numeric', month: 'short' })}</time> : <span>No date</span>
);

/** Whole days between two calendar days, or null when either is unknown or they run backwards. */
function daysBetween(from: string | null, to: string | null): number | null {
  if (!from || !to || to < from) return null;
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/**
 * From applied to answered on one line: a dot for each, and the days in between. The second dot is hollow until the
 * owner confirms what the answer was. Days are calendar days in the owner's time zone, like 2026-12-14.
 */
export function AnswerTrail({ start = 'applied', applied, answered, outcome, label, state = 'confirmed' }: {
  /** Where the job stood before the answer, when that wasn't Applied: a receipt can come for a job only saved so far. */
  start?: Status;
  applied: string | null;
  answered: string | null;
  /** Colours the second dot. `unclear` waits for the owner to choose, null changes nothing on the job. */
  outcome: Status | 'unclear' | null;
  label: string;
  state?: 'suggested' | 'probably' | 'confirmed' | 'ignored';
}) {
  const days = daysBetween(applied, answered);
  return (
    <div className={`${styles.trail} ${outcome && outcome !== 'unclear' ? `s-${outcome}` : ''}`} data-state={state} data-unclear={outcome === 'unclear' || undefined}>
      <span className={styles.point}><strong>{ANSWER_LABEL[start]}</strong><Day day={applied} /></span>
      <span className={styles.line}>
        <i className={`${styles.from} s-${start}`} aria-hidden />
        <i className={styles.rule} aria-hidden />
        {days !== null && <><span>{days === 0 ? 'Same day' : `${days} ${days === 1 ? 'day' : 'days'}`}</span><i className={styles.rule} aria-hidden /></>}
        <i className={styles.to} aria-hidden />
      </span>
      <span className={styles.point}><strong>{label}</strong><Day day={answered} /></span>
    </div>
  );
}
