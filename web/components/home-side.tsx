'use client';

import Link from 'next/link';
import type { Status } from '@shared/types';
import { formatCalendarDay } from '@shared/calendar-day';
import { ANSWER_LABEL, AnswerTrail } from '@/components/answer-trail';
import { useKeptJobs } from '@/components/home-kept';
import { HomeSection } from '@/components/home-list';
import listStyles from '@/components/home-list.module.css';
import styles from './home-side.module.css';

export interface SentDay {
  /** A calendar day in the owner's time zone, like 2026-12-14. */
  day: string;
  count: number;
}

const short = (day: string) => formatCalendarDay(day, { day: 'numeric', month: 'short' });

/** Applications sent on each of the last days, today last. */
export function SentChart({ days }: { days: SentDay[] }) {
  const total = days.reduce((sum, { count }) => sum + count, 0);
  if (!total) return null;
  const best = days.reduce((top, day) => (day.count > top.count ? day : top));
  const first = days[0]!;
  return (
    <HomeSection id="sent" title={`Sent, last ${days.length} days`} count={total}>
      <div className={styles.columns} role="img" aria-label={`Applications sent per day since ${short(first.day)}: ${total} in total, most on ${short(best.day)} with ${best.count}.`}>
        {days.map(({ day, count }) => <i key={day} title={`${short(day)}: ${count}`} data-none={!count || undefined} style={{ height: count ? `${Math.max(12, (count / best.count) * 100)}%` : undefined }} />)}
      </div>
      <div className={styles.ends} aria-hidden><time dateTime={first.day}>{short(first.day)}</time><span>Today</span></div>
    </HomeSection>
  );
}

export interface LatestAnswer {
  id: string;
  company: string;
  title: string;
  status: Status;
  applied: string | null;
  answered: string;
}

/** The latest rejections, for how long each took. Answers that keep a job open are under In conversation. */
export function LatestAnswers({ answers }: { answers: LatestAnswer[] }) {
  const kept = useKeptJobs();
  const listed = answers.filter((answer) => !kept.has(answer.id));
  if (!listed.length) return null;
  return (
    <HomeSection id="answers" title="Latest answers">
      <ul className={`${listStyles.rows} ${styles.answers}`}>
        {listed.map((answer) => (
          <li key={answer.id}>
            <Link href={`/jobs/${answer.id}`}>{answer.company || answer.title || 'Unnamed job'}</Link>
            <AnswerTrail applied={answer.applied} answered={answer.answered} outcome={answer.status} label={ANSWER_LABEL[answer.status]} />
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
