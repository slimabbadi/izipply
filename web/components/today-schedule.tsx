'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HomeRow, HomeRows, HomeSection } from '@/components/home-list';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { completeActivityAction } from '@/lib/actions';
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

/** Overdue, today and the next seven days, soonest first. Nothing here changes a job's status. */
export function TodaySchedule({ rows }: { rows: ScheduleRow[] }) {
  const expansion = useListExpansion(5);
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const { busy, run, show } = useBulkTask();
  const open = rows.filter((row) => !done.has(row.id));
  if (!open.length) return null;

  const finish = (row: ScheduleRow) => run(async () => {
    if (!await completeActivityAction(row.id)) return show('That item changed since. Reload Home to see it.', undefined, { failed: true });
    setDone((now) => new Set(now).add(row.id));
    show(`${row.kind} for ${row.company || row.title || 'this job'} is done.`);
  });

  return (
    <HomeSection id="schedule" title="Coming up" tool={<Link href="/calendar" className={styles.go}>Calendar</Link>}>
      <HomeRows id="schedule-list">
        {open.slice(0, expansion.limit('schedule')).map((row) => (
          <HomeRow
            key={row.id}
            dated
            name={row.company || 'Unknown company'}
            sub={row.title}
            href={`/jobs/${row.jobId}`}
            what={<><strong data-attention={row.over || undefined}>{row.when}</strong><span>{row.kind}</span></>}
            act={row.now && (
              <Button className="h-8 px-3" disabled={busy} aria-label={`Done: ${row.kind}, ${row.company || row.title}`} onClick={() => finish(row)}>Done</Button>
            )}
          />
        ))}
      </HomeRows>
      <ShowMore listId="schedule-list" total={open.length} preview={5} expanded={expansion.isExpanded('schedule')} onToggle={() => expansion.toggle('schedule')} />
    </HomeSection>
  );
}
