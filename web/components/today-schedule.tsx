'use client';

import Link from 'next/link';
import { useKeptJobs, useSettled } from '@/components/home-kept';
import { HomeSection } from '@/components/home-list';
import listStyles from '@/components/home-list.module.css';
import { InterviewInvite } from '@/components/interview-invite';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { completeActivityAction, reopenActivityAction } from '@/lib/actions';
import type { InvitationView } from '@/lib/invitation-view';
import styles from './today-schedule.module.css';

/** One scheduled item on Home, drawn ready: labels and dates are the server's to compute. */
export interface ScheduleRow {
  id: string;
  jobId: string;
  /** Interview, Follow-up or Deadline. */
  kind: string;
  company: string;
  title: string;
  /** Day and time as text that sorts, soonest first. */
  at: string;
  /** The day as the owner reads it, with the time when there is one. */
  when: string;
  over: boolean;
  /** Overdue or today, so it can be ticked off here. */
  now: boolean;
}

/** An interview from an email the owner confirmed, still waiting to be added, changed or removed. */
export interface OfferRow {
  jobId: string;
  company: string;
  title: string;
  invite: InvitationView;
}

const OFFER = { add: 'Not in your calendar yet', update: 'Time changed', remove: 'Cancelled', added: 'In your calendar' } as const;
const OFFER_DONE = {
  add: 'Interview added to your calendar.', update: 'Interview time updated.', remove: 'Interview removed from your calendar.',
  dismiss: 'Interview offer dismissed.',
} as const;

const CHANGED = 'That item changed since. Reload Home to see it.';

/** Ticks one scheduled item off from a row that stays for its job, with Undo in the toast. */
export function useFinish() {
  const { saving, run, show } = useBulkTask();
  const finish = ({ id, kind, name }: { id: string; kind: string; name: string }) => run(async () => {
    if (!await completeActivityAction(id)) return show(CHANGED, undefined, { failed: true });
    show(`${kind} for ${name} is done.`, () => run(async () => {
      show(await reopenActivityAction(id) ? `${kind} for ${name} is open again.` : 'Nothing reopened: that item changed since.');
    }));
  }, [id]);
  return { saving, finish };
}

const soonestFirst = (a: ScheduleRow, b: ScheduleRow) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1);

/**
 * Interview offers first, because they wait for an answer, then overdue, today and the next seven days, soonest
 * first. A finished item stays in place with Undo until the owner leaves Home. Nothing here changes a job's status.
 */
export function TodaySchedule({ rows, offers = [] }: { rows: ScheduleRow[]; offers?: OfferRow[] }) {
  const expansion = useListExpansion(5);
  const kept = useKeptJobs();
  const { saving, run, show } = useBulkTask();
  const settled = useSettled<ScheduleRow, { saving: boolean }>('schedule', rows, soonestFirst);
  // A reply confirmed above offers its own interview, where it stands.
  const open = offers.filter((offer) => !kept.has(offer.jobId));
  if (!settled.list.length && !open.length) return null;

  const nameOf = (row: ScheduleRow) => row.company || row.title || 'this job';
  const failed = (text: string) => show(text, undefined, { failed: true });
  const finish = (row: ScheduleRow) => {
    settled.settle(row, row.jobId, { saving: true });
    return run(async () => {
      try {
        if (await completeActivityAction(row.id)) return settled.update(row.id, { saving: false });
        settled.drop(row.id);
        failed(CHANGED);
      } catch {
        settled.drop(row.id);
        failed('That didn’t save. Check your connection and try again.');
      }
    }, [row.id]);
  };
  const reopen = (row: ScheduleRow) => run(async () => {
    if (await reopenActivityAction(row.id)) return settled.reopen(row.id);
    settled.drop(row.id);
    failed('Nothing reopened: that item changed since.');
  }, [row.id]);

  return (
    <HomeSection id="schedule" title="Due soon" count={settled.list.filter(({ state }) => !state).length + open.length || undefined}
      tool={<Link href="/calendar" className={listStyles.go}>Calendar</Link>}>
      <ul id="schedule-list" className={listStyles.rows}>
        {open.map(({ jobId, company, title, invite }) => (
          <li key={`${jobId} ${invite.uid}`} className={styles.offer}>
            <span className={styles.what}><Link href={`/jobs/${jobId}`}>{company || title || 'Unknown company'}</Link><span className={styles.late}>{OFFER[invite.kind]}</span></span>
            <InterviewInvite invite={invite} inline onDone={(action) => show(OFFER_DONE[action])} />
          </li>
        ))}
        {settled.list.slice(0, expansion.limit('schedule')).map(({ row, state }) => (
          <li key={row.id} className={styles.row} aria-busy={saving.has(row.id) || undefined}>
            <span className={row.over && !state ? styles.late : undefined}>{state ? 'Done' : row.when}</span>
            <span className={styles.what}><Link href={`/jobs/${row.jobId}`}>{row.company || row.title || 'Unknown company'}</Link><span>{row.kind}</span></span>
            {/* One button that changes its word, so the keyboard stays where it is. */}
            {row.now && (
              <Button className="h-8 px-3" variant={state ? 'quiet' : 'default'} aria-label={`${state ? 'Undo' : 'Done'}: ${row.kind}, ${nameOf(row)}`}
                onClick={() => { if (!saving.has(row.id) && !state?.saving) (state ? reopen : finish)(row); }}>
                {state ? 'Undo' : 'Done'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ShowMore listId="schedule-list" total={settled.list.length} preview={5} expanded={expansion.isExpanded('schedule')} onToggle={() => expansion.toggle('schedule')} />
    </HomeSection>
  );
}
