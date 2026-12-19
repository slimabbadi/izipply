'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Fold } from '@/components/bulk';
import { SCHEDULE_AHEAD } from '@/lib/activities';
import { completeActivityAction } from '@/lib/actions';
import styles from './today-schedule.module.css';

/** One scheduled item on Today, drawn ready: labels and dates are the server's to compute. */
export interface ScheduleRow {
  id: string;
  jobId: string;
  day: string;
  /** The kind as the owner reads it, with the interview's time of day. */
  label: string;
  /** The job it belongs to, as on the board. */
  job: string;
  notes: string;
  when: string;
  over: boolean;
}

/**
 * The schedule on Today: every overdue item, today's, and the next seven days. Rows link to
 * the job; the compact view can mark an item done in place, and nothing changes a job's status.
 */
export function TodaySchedule({ today, rows, compact: withCompact = true }: { today: string; rows: ScheduleRow[]; compact?: boolean }) {
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(false);
  const [busy, start] = useTransition();
  const active = rows.filter((row) => !done.has(row.id));
  const groups = [
    { id: 'overdue', title: 'Overdue', rows: active.filter((r) => r.day < today) },
    { id: 'today', title: 'Today', rows: active.filter((r) => r.day === today) },
    { id: 'upcoming', title: `Next ${SCHEDULE_AHEAD} days`, rows: active.filter((r) => r.day > today) },
  ].filter((g) => g.rows.length);
  if (!groups.length) return null;

  const finish = (id: string) => start(async () => {
    setFailed(false);
    try {
      if (await completeActivityAction(id)) setDone((now) => new Set(now).add(id));
      else setFailed(true);
    } catch {
      setFailed(true);
    }
  });

  const compact = (
    <>
      <ul className="list compact-list" aria-label="Schedule summary">
        {groups.flatMap((group) => group.rows).map((row) => (
          <li key={row.id} data-over={row.over || undefined}>
            <Link href={`/jobs/${row.jobId}`} className="compact-main">
              <span className="compact-name">{row.label}{row.job ? ` · ${row.job}` : ''}</span>
              <span className={styles.when} data-over={row.over || undefined}>{row.when}</span>
            </Link>
            <span className="compact-actions">
              <button type="button" className="btn" disabled={busy}
                aria-label={`Done: ${row.label}${row.job ? ` · ${row.job}` : ''}`}
                onClick={() => finish(row.id)}>
                Done
              </button>
            </span>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="problem">That didn’t save. Check your connection and try again.</p>}
    </>
  );

  return (
    <Fold scope="today" id="schedule" title="Schedule" count={active.length} compact={withCompact ? compact : undefined}
      hint="Open a job to complete an item, reschedule it, or take it off the list.">
      <div className={styles.groups}>
        {groups.map((group) => (
          <div key={group.id} className={styles.group}>
            <h4 className={styles.groupTitle}>{group.title} <span className="count">{group.rows.length}</span></h4>
            <ul className="list">
              {group.rows.map((row) => (
                <li key={row.id}>
                  <Link href={`/jobs/${row.jobId}`} className="line">
                    <span className="who">
                      <strong>{row.label}</strong>
                      <span>{[row.job, row.notes].filter(Boolean).join(' — ')}</span>
                    </span>
                    <span className={styles.when} data-over={row.over || undefined}>{row.when}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Fold>
  );
}
