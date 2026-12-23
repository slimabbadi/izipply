'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { InterviewInvite } from '@/components/interview-invite';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { completeActivityAction, reopenActivityAction } from '@/lib/actions';
import type { InvitationView } from '@/lib/invitation-view';
import styles from './home-list.module.css';

/** One scheduled item on Home, drawn ready: labels and dates are the server's to compute. */
export interface ScheduleRow {
  id: string;
  jobId: string;
  /** Interview, Follow-up or Deadline. */
  kind: string;
  company: string;
  title: string;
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

/**
 * Interview offers first, because they wait for an answer, then overdue, today and the next seven days, soonest
 * first. Nothing here changes a job's status.
 */
export function TodaySchedule({ rows, offers = [] }: { rows: ScheduleRow[]; offers?: OfferRow[] }) {
  const expansion = useListExpansion(5);
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const { saving, run, show } = useBulkTask();
  const open = rows.filter((row) => !done.has(row.id));
  if (!open.length && !offers.length) return null;

  const nameOf = (row: ScheduleRow) => row.company || row.title || 'this job';
  const reopen = (row: ScheduleRow) => run(async () => {
    const reopened = await reopenActivityAction(row.id);
    setDone((now) => new Set([...now].filter((id) => id !== row.id)));
    show(reopened ? `${row.kind} for ${nameOf(row)} is open again.` : 'Nothing reopened: that item changed since.');
  });
  const finish = (row: ScheduleRow) => run(async () => {
    if (!await completeActivityAction(row.id)) return show('That item changed since. Reload Home to see it.', undefined, { failed: true });
    setDone((now) => new Set(now).add(row.id));
    show(`${row.kind} for ${nameOf(row)} is done.`, () => reopen(row));
  }, [row.id]);

  return (
    <HomeSection id="schedule" title="Coming up" tool={<Link href="/calendar" className={styles.go}>Calendar</Link>}>
      <HomeRows id="schedule-list">
        {offers.map(({ jobId, company, title, invite }) => (
          <HomeRow
            key={`${jobId} ${invite.uid}`}
            name={company || 'Unknown company'}
            sub={title}
            href={`/jobs/${jobId}`}
            what={<strong data-attention>{OFFER[invite.kind]}</strong>}
            note={<InterviewInvite invite={invite} inline onDone={(action) => show(OFFER_DONE[action])} />}
          />
        ))}
        {open.slice(0, expansion.limit('schedule')).map((row) => (
          <HomeRow
            key={row.id}
            dated
            busy={saving.has(row.id)}
            name={row.company || 'Unknown company'}
            sub={row.title}
            href={`/jobs/${row.jobId}`}
            what={<><strong data-attention={row.over || undefined}>{row.when}</strong><span>{row.kind}</span></>}
            act={row.now && (
              <Button className="h-8 px-3" disabled={saving.has(row.id)} aria-label={`Done: ${row.kind}, ${row.company || row.title}`} onClick={() => finish(row)}>Done</Button>
            )}
          />
        ))}
      </HomeRows>
      <ShowMore listId="schedule-list" total={open.length} preview={5} expanded={expansion.isExpanded('schedule')} onToggle={() => expansion.toggle('schedule')} />
    </HomeSection>
  );
}
