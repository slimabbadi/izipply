'use client';

import Link from 'next/link';
import { useActionState, useEffect, useMemo, useOptimistic, useState } from 'react';
import { JOB_SORT_CHOICES, filterItems, jobListView, jobSort, sortItems, sourceLabel } from '@shared/list-view';
import type { Status } from '@shared/types';
import { STATUS_LABEL, STATUSES } from '@shared/types';
import { Highlight, ListControls, listOptions } from '@shared-ui/ListControls';
import { useSelection } from '@shared-ui/useSelection';
import { Fold, PickBox, SelectionBar } from '@/components/bulk';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useListView } from '@/components/use-list-view';
import { useJobBulk, useSingleNoResponse, useSingleReplyStatus } from '@/components/use-bulk';
import type { JobOptimistic } from '@/components/use-bulk';
import { ScheduleForm } from '@/components/job-schedule';
import { addActivityAction, type FormResult } from '@/lib/actions';
import type { jobCard } from '@/lib/jobs';
import { QUIET_DAYS, todayGroup } from '@/lib/stages';
import { waitScale } from '@/lib/wait-track';

type Job = ReturnType<typeof jobCard>;

const groups = ([
  ['replied', 'Other new replies'],
  ['waiting', 'Waiting to hear'],
  ['talking', 'In conversation'],
  ['unsent', 'Not sent yet'],
] as const).map(([id, title]) => ({ id, title, includes: (j: Job) => todayGroup(j) === id }));

export function TodayJobs({ jobs, timeZone, replySuggestions }: {
  jobs: Job[];
  timeZone: string;
  replySuggestions: Record<string, { emailId: string; status: Status }>;
}) {
  const [listed, optimistic] = useOptimistic(jobs, (list, change: Parameters<JobOptimistic>[0]) => {
    if ('noResponseAt' in change) {
      return list.map((j) => (change.ids.includes(j.id) ? { ...j, noResponseAt: change.noResponseAt } : j));
    }
    return change.status === 'deleted'
      ? list.filter((j) => !change.ids.includes(j.id))
      : list.map((j) => (change.ids.includes(j.id) ? { ...j, status: change.status as Job['status'] } : j));
  });
  const { view: chosen, update, busy: viewBusy } = useListView('jobs-');
  const view = useMemo(() => jobListView(chosen), [chosen]);
  const relevant = listed.filter((job) => groups.some((group) => group.includes(job)));
  const visible = sortItems(filterItems(relevant, view, { timeZone }), jobSort(view));
  const expansion = useListExpansion();
  const groupViews = groups.map((group) => {
    const rows = visible.filter(group.includes);
    return { ...group, relevant: relevant.some(group.includes), rows, shown: rows.slice(0, expansion.limit(group.id)) };
  });
  const order = groupViews.flatMap((group) => group.shown.map((job) => job.id));
  const picks = useSelection('today-jobs', order);
  const bulk = useJobBulk(picks, optimistic);
  const single = useSingleNoResponse(optimistic);
  const singleReply = useSingleReplyStatus(optimistic);
  const selected = groupViews.flatMap((group) => group.shown).filter((job) => picks.has(job.id));
  const ready = selected.filter((job) => job.status === 'applied' && job.noResponseAt === null).length;
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayDay = format.format(new Date());
  const today = Date.parse(todayDay);
  const daysWaiting = (job: Job) => Math.max(0, (today - Date.parse(format.format(job.appliedAt ?? today))) / 86_400_000);

  const groupList = ({ id, title, relevant: hasRelevant, rows, shown }: (typeof groupViews)[number]) => {
    if (!hasRelevant) return null;
    // Scale to the lines on screen, so the longest wait you can see fills the track.
    const scale = waitScale(id === 'waiting' ? shown.map(daysWaiting) : [], QUIET_DAYS);
    const listId = `today-${id}-jobs`;
    const compact = shown.length ? (
      <ul className="list compact-list" aria-label={`${title} summary`}>
        {shown.map((j) => {
          const days = id === 'waiting' ? daysWaiting(j) : 0;
          const label = [j.company || 'Unknown company', j.title].filter(Boolean).join(', ');
          return (
            <li key={j.id}>
              <span className="compact-main">
                {id === 'waiting' ? (
                  <span className="days" data-quiet={days >= QUIET_DAYS || undefined}>
                    {days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'}`}
                  </span>
                ) : <span className={`status s-${j.status}`}>{STATUS_LABEL[j.status]}</span>}
                <Link className="compact-name" href={`/jobs/${j.id}`}>{label}</Link>
              </span>
              {id === 'waiting' && (() => {
                const suggestion = replySuggestions[j.id];
                const name = j.company || j.title || 'Job';
                return (
                  <span className="compact-actions">
                    <button
                      type="button"
                      className={suggestion ? `btn s-${suggestion.status}` : 'btn'}
                      disabled={single.busy || singleReply.busy}
                      onClick={suggestion
                        ? () => singleReply.mark(j.id, name, suggestion.emailId, suggestion.status)
                        : () => single.mark(j.id, name)}
                    >
                      {suggestion ? `Mark as ${STATUS_LABEL[suggestion.status].toLowerCase()}` : 'No response'}
                    </button>
                  </span>
                );
              })()}
            </li>
          );
        })}
      </ul>
    ) : <p className="hint">No matches in this group.</p>;
    return (
      <Fold key={id} scope="today" id={id} title={title} count={rows.length} compact={compact}
        hint={id === 'waiting' ? `Lines are scaled to the longest wait shown. Past ${QUIET_DAYS} days, it’s worth a follow-up${scale.tick === null ? '.' : ', marked by the tick.'} If there’s still no answer, mark it No response.` : undefined}>
        {rows.length ? (
          <ul id={listId} className={id === 'waiting' ? 'list waiting' : 'list'}
            data-tick={scale.tick === null ? undefined : ''} style={scale.tick === null ? undefined : { '--due': `${scale.tick}%` } as React.CSSProperties}>
            {shown.map((j) => {
              const days = id === 'waiting' ? daysWaiting(j) : 0;
              return (
                <li key={j.id} className="today-item" data-selected={picks.has(j.id) || undefined}>
                  <PickBox checked={picks.has(j.id)} label={`Select ${j.company || j.title || 'job'}`} onPick={(range) => picks.toggle(j.id, range)} />
                  <Link href={`/jobs/${j.id}`} className={id === 'waiting' ? 'wait' : 'line'} data-quiet={days >= QUIET_DAYS || undefined}>
                    <span className="who">
                      <strong><Highlight text={j.company || 'Unknown company'} query={view.query} /></strong>
                      <span className="who-meta">
                        <span className="who-role"><Highlight text={j.title} query={view.query} /></span>
                        {j.newReplies > 0 && <span className="new-reply">New reply</span>}
                      </span>
                    </span>
                    {id === 'waiting' ? (
                      <>
                        <span className="track" aria-hidden="true"><span style={{ '--fill': scale.fill(days) / 100 } as React.CSSProperties} /></span>
                        <span className="days">{days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'}`}</span>
                      </>
                    ) : <span className={`status s-${j.status}`}>{STATUS_LABEL[j.status]}</span>}
                  </Link>
                  {id === 'waiting' && (
                    <WaitingActions
                      jobId={j.id}
                      today={todayDay}
                      busy={single.busy || singleReply.busy}
                      suggestion={replySuggestions[j.id]}
                      onNoResponse={() => single.mark(j.id, j.company || j.title || 'Job')}
                      onMarkStatus={(emailId, status) => singleReply.mark(j.id, j.company || j.title || 'Job', emailId, status)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        ) : <p className="hint">No matches in this group.</p>}
        <ShowMore listId={listId} total={rows.length} expanded={expansion.isExpanded(id)} onToggle={() => expansion.toggle(id)} />
      </Fold>
    );
  };

  return (
    <section aria-label="Your jobs" className="today-jobs" onKeyDown={picks.onKeyDown}>
      <ListControls label="Search today’s jobs" placeholder="Search company, role or place" view={view} update={update} busy={viewBusy}
        count={visible.length} total={relevant.length} noun="jobs" dates={['applied', 'activity']}
        statuses={STATUSES.filter((s) => relevant.some((j) => j.status === s))}
        sources={listOptions(relevant.map((j) => sourceLabel(j.source)))} companies={listOptions(relevant.map((j) => j.company))}
        sorts={JOB_SORT_CHOICES} defaultSort="Newest applied" flags={['replies', 'disputed', 'unnamed']} />
      {groupList(groupViews[0]!)}
      {groupList(groupViews[1]!)}
      <div className="split">{groupViews.slice(2).map(groupList)}</div>
      {picks.count > 0 && (
        <SelectionBar
          label="Selected jobs"
          count={picks.count}
          total={order.length}
          note={ready < selected.length ? 'Only jobs waiting to hear can be marked no response.' : undefined}
          onSelectAll={picks.selectAll}
          onClear={picks.clear}
        >
          <button type="button" className="btn" disabled={bulk.busy || !ready} onClick={bulk.markNoResponse}>
            No response
          </button>
        </SelectionBar>
      )}
    </section>
  );
}

/**
 * The quick follow-up on a waiting row. Opening it only shows the schedule form, prefilled for
 * this job and today; the schedule changes when the owner confirms, and the job's status never does.
 */
function WaitingActions({ jobId, today, busy, suggestion, onNoResponse, onMarkStatus }: {
  jobId: string;
  today: string;
  busy: boolean;
  suggestion?: { emailId: string; status: Status };
  onNoResponse: () => void;
  onMarkStatus: (emailId: string, status: Status) => void;
}) {
  const [open, setOpen] = useState(false);
  const [result, action, saving] = useActionState<FormResult | null, FormData>(addActivityAction.bind(null, jobId), null);

  // A saved follow-up closes the form; its row appears in the schedule above.
  useEffect(() => {
    if (result?.ok) setOpen(false);
  }, [result]);

  return (
    <>
      <div className="wait-actions">
        <button type="button" className="btn quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
          Follow up
        </button>
        <button
          type="button"
          className={suggestion ? `btn s-${suggestion.status}` : 'btn'}
          disabled={busy}
          onClick={suggestion ? () => onMarkStatus(suggestion.emailId, suggestion.status) : onNoResponse}
        >
          {suggestion ? `Mark as ${STATUS_LABEL[suggestion.status].toLowerCase()}` : 'No response'}
        </button>
      </div>
      {open && (
        <div className="follow-up">
          <p className="hint">Adds to the schedule on this job. The job’s status stays as it is.</p>
          {/* A save that landed closes this form; opening it again starts clean. */}
          <ScheduleForm action={action} busy={saving} today={today} submit="Schedule" result={result?.ok ? null : result} />
          <button type="button" className="btn quiet" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
    </>
  );
}
