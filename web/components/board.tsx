'use client';

import Link from 'next/link';
import { useEffect, useMemo, useOptimistic, useState, useTransition } from 'react';
import type { Status } from '@shared/types';
import { ARRANGEMENT_LABEL, STATUS_LABEL, STATUSES } from '@shared/types';
import { JOB_SORT_CHOICES, filterItems, hasFilters, jobListView, jobSort, sortItems, sourceLabel } from '@shared/list-view';
import { Highlight, ListControls, listOptions } from '@shared-ui/ListControls';
import { FoundActions, FoundList, JobList } from '@/components/job-list';
import { LayoutToggle } from '@/components/layout-toggle';
import { StartGuide } from '@/components/start-guide';
import { useJobLayout } from '@/components/use-job-layout';
import { useListView } from '@/components/use-list-view';
import type { jobCard } from '@/lib/jobs';
import { ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PickBox, SelectionBar } from '@/components/bulk';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useNotice } from '@/components/notice';
import { plural, useAddFound, useIgnore, useJobBulk } from '@/components/use-bulk';
import { setStatusAction, undoStatusAction } from '@/lib/actions';
import { STAGES } from '@shared/stages';
import { useDisclosure } from '@/lib/use-disclosure';
import { useMediaQuery } from '@/lib/use-media-query';
import { isNoResponse } from '@/lib/no-response';
import { useSelection } from '@shared-ui/useSelection';

type Card = ReturnType<typeof jobCard> & { when: string; quiet: boolean; appliedWhen: string; activityWhen: string };

/** A rejection found in the mail for a company with no job on the board yet. */
interface FoundRejection {
  key: string;
  ids: string[];
  company: string;
  role: string;
  title: string;
  subject: string;
  text: string[];
  status: Status;
  source: string;
  receivedAt: number;
  updatedAt: number;
  hasReplies: boolean;
  disputed: boolean;
  when: string;
}

export function Board({ jobs, rejections, timeZone }: { jobs: Card[]; rejections: FoundRejection[]; timeZone: string }) {
  const [shown, move] = useOptimistic(jobs, (
    list,
    next: { ids: string[]; status: Status | 'deleted' } | { ids: string[]; noResponseAt: number | null },
  ) => {
    if ('noResponseAt' in next) {
      return list.map((j) => (next.ids.includes(j.id) ? { ...j, noResponseAt: next.noResponseAt } : j));
    }
    return next.status === 'deleted'
      ? list.filter((j) => !next.ids.includes(j.id))
      : list.map((j) => (next.ids.includes(j.id) ? { ...j, status: next.status as Status } : j));
  });
  const [moving, start] = useTransition();
  const { view: chosen, update, busy: viewBusy } = useListView();
  const view = useMemo(() => jobListView(chosen), [chosen]);
  const { layout, setLayout } = useJobLayout();
  const listed = layout === 'list';
  const [stage, setStage] = useState(1);
  const [over, setOver] = useState<number | null>(null);
  const show = useNotice();
  const folds = useDisclosure('board');
  const expansion = useListExpansion();
  const phone = useMediaQuery('(max-width: 760px)');
  const canFold = useMediaQuery('(min-width: 1101px)');

  function change(job: Card, status: Status, canUndo = true) {
    if (job.status === status) return;
    start(async () => {
      move({ ids: [job.id], status });
      try {
        await setStatusAction(job.id, status);
        // Undo takes the change back out of the timeline, not just the column.
        const takeBack = () => start(async () => {
          move({ ids: [job.id], status: job.status });
          try {
            const reverted = await undoStatusAction(job.id, status);
            if (!reverted) show('That change can’t be undone any more: the status has moved on since.');
          } catch {
            show('That change wasn’t taken back. Check your connection and try again.', undefined, { failed: true });
          }
        });
        show(
          `${job.company || 'Job'} moved to ${STATUS_LABEL[status]}. Undo back to ${STATUS_LABEL[job.status]}.`,
          canUndo ? takeBack : undefined,
        );
      } catch {
        show(`${job.company || 'The job'} couldn’t be moved. Check your connection and try again.`, undefined, { failed: true });
      }
    });
  }

  const filtered = hasFilters(view);
  const found = sortItems(filterItems(shown, view, { timeZone }), jobSort(view));
  const noResponse = found.filter(isNoResponse);
  const activeFound = found.filter((j) => !isNoResponse(j));
  const withdrawn = activeFound.filter((j) => j.status === 'withdrawn');
  const fromMail = sortItems(filterItems(rejections, view, { timeZone }), jobSort(view));
  const folded = (label: string) => !folds.isOpen(label);
  const noResponseOpen = filtered || folds.isOpen('noResponse', false);
  const withdrawnOpen = filtered || folds.isOpen('withdrawn', false);

  const stageLists = STAGES.map((s) => {
    const cards = activeFound.filter((j) => s.statuses.includes(j.status));
    const mail = s.drop === 'rejected' ? fromMail : [];
    const limit = expansion.limit(s.drop);
    return {
      ...s, total: cards.length + mail.length, jobIds: cards.map((j) => j.id),
      cards: cards.slice(0, limit), mail: mail.slice(0, Math.max(0, limit - cards.length)),
    };
  });
  const shownNoResponse = noResponse.slice(0, expansion.limit('noResponse'));
  const shownWithdrawn = withdrawn.slice(0, expansion.limit('withdrawn'));
  const visibleStages = (phone ? [stageLists[stage]] : stageLists).filter((s) => !canFold || !folded(s.label));
  // Selection follows what is drawn: the table's rows top to bottom, or the board's cards column by column.
  const jobOrder = listed
    ? [
        ...found.filter((j) => j.status !== 'withdrawn' && !isNoResponse(j)).map((j) => j.id),
        ...(noResponseOpen ? noResponse.map((j) => j.id) : []),
        ...(withdrawnOpen ? withdrawn.map((j) => j.id) : []),
      ]
    : [
        ...visibleStages.flatMap((s) => s.cards),
        ...(noResponseOpen ? shownNoResponse : []),
        ...(withdrawnOpen ? shownWithdrawn : []),
      ].map((j) => j.id);
  const mailOrder = listed ? fromMail.map((r) => r.key) : visibleStages.flatMap((s) => s.mail.map((r) => r.key));
  const picks = useSelection('board-jobs', jobOrder);
  const mailPicks = useSelection('board-found', mailOrder);

  const bulk = useJobBulk(picks, move);
  const [rejecting, setRejecting] = useState(false);
  useEffect(() => {
    if (picks.count === 0) setRejecting(false);
  }, [picks.count]);
  // Rejected can be left without a date, so choosing it for the selection asks first.
  const requestMove = (to: Status) => {
    if (to === 'rejected') return setRejecting(true);
    setRejecting(false);
    bulk.moveSelected(to);
  };
  const moveRejected = (undated: boolean) => {
    setRejecting(false);
    bulk.moveSelected('rejected', undated);
  };
  const pickedMail = fromMail.filter((r) => mailPicks.has(r.key));
  const namedMail = pickedMail.filter((r) => r.company);
  const addMail = useAddFound(mailPicks.clear);
  const ignoreMail = useIgnore('found', (n) => plural(n, 'application'), mailPicks.clear);

  const foldedAll = STAGES.every((s) => folded(s.label));
  const columns = STAGES.map((s) => (folded(s.label) ? '48px' : 'minmax(0, 1fr)')).join(' ');

  return (
    <>
      <div className="topbar page-head compact wide">
        <div>
          <h1 className="crumb">Jobs</h1>
          <p className="page-meta">
            {plural(shown.length, 'job')} · {shown.filter((j) => j.status === 'applied' && !isNoResponse(j)).length} waiting to hear
            {rejections.length > 0 && ` · ${rejections.length} found in email`}
          </p>
        </div>
        <div className="topbar-actions">
          {!listed && (
            // Columns fold only where all five fit side by side.
            <Button variant="quiet" className="hidden min-[1101px]:inline-flex" onClick={() => folds.setMany(STAGES.map((s) => s.label), foldedAll)}>
              {foldedAll ? 'Expand all' : 'Collapse all'}
            </Button>
          )}
          {/* Phones reach Add job from the tab bar, so the page's copy hides there. */}
          <Button asChild variant="primary" className="max-desk:hidden"><Link href="/jobs/new"><Plus className="icon" size={16} aria-hidden />Add job</Link></Button>
        </div>
      </div>

      <div className="content wide board-content" data-selecting={picks.count + mailPicks.count > 0 || undefined} onKeyDown={picks.onKeyDown}>
        {jobs.length === 0 && rejections.length === 0 && <StartGuide />}
        <ListControls label="Search jobs" placeholder="Search company, role or place" view={view} update={update}
          count={found.length + fromMail.length} total={shown.length + rejections.length} noun="jobs"
          countAtRest={false} busy={moving || viewBusy}
          statuses={STATUSES} dates={['applied', 'activity', 'received']}
          sources={listOptions([...jobs, ...rejections].map((j) => sourceLabel(j.source)))}
          companies={listOptions([...jobs, ...rejections].map((j) => j.company))}
          tags={listOptions(jobs.flatMap((j) => j.tags))}
          sorts={[...JOB_SORT_CHOICES, 'received', 'received-oldest']} defaultSort="Newest applied"
          flags={['replies', 'disputed', 'unnamed', 'favourite']}>
          <LayoutToggle layout={layout} onChange={setLayout} />
        </ListControls>
        {listed && (
          <>
            {found.length > 0 && (
              <JobList jobs={found} query={view.query} picks={picks} onChange={change}
                noResponseOpen={noResponseOpen} onNoResponseFold={(open) => folds.setOpen('noResponse', open)}
                withdrawnOpen={withdrawnOpen} canFold={!filtered} onFold={(open) => folds.setOpen('withdrawn', open)} />
            )}
            {fromMail.length > 0 && <FoundList rejections={fromMail} query={view.query} picks={mailPicks} />}
            {found.length + fromMail.length === 0 && !filtered && <p className="column-empty">No jobs yet. Add one to start tracking your search.</p>}
          </>
        )}
        {!listed && (
        <>
        <div className="stage-tabs" role="group" aria-label="Stage">
          {stageLists.map((s, i) => (
            <button key={s.label} type="button" aria-pressed={stage === i} onClick={() => setStage(i)}>
              {s.label} <span className="count">{s.total}</span>
            </button>
          ))}
        </div>

        <div className="board" style={{ '--cols': columns } as React.CSSProperties}>
          {stageLists.map((s, i) => {
            const { cards, mail } = s;
            const listId = `board-${s.drop}`;
            // Every job in the column, including the ones a preview hides.
            const inColumn = s.jobIds;
            const picked = inColumn.filter(picks.has).length;
            const all = picked === inColumn.length;
            return (
              <section
                key={s.label}
                aria-label={s.label}
                data-current={stage === i || undefined}
                data-over={over === i || undefined}
                data-folded={folded(s.label) || undefined}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(i);
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const job = shown.find((j) => j.id === e.dataTransfer.getData('text/plain'));
                  if (!job || s.statuses.includes(job.status)) return;
                  // Dragging one of several picked cards takes them all.
                  if (picks.has(job.id) && picks.count > 1) requestMove(s.drop);
                  else change(job, s.drop);
                }}
              >
                <div className="column-tools">
                  {inColumn.length > 1 && (
                    <PickBox
                      checked={all}
                      partly={picked > 0}
                      label={`Select all in ${s.label}`}
                      onPick={() => {
                        if (all) return picks.set(picks.ids.filter((id) => !inColumn.includes(id)));
                        // Only drawn cards stay picked, so show the whole column before picking it.
                        if (cards.length < inColumn.length) expansion.toggle(s.drop);
                        picks.set([...new Set([...picks.ids, ...inColumn])]);
                      }}
                    />
                  )}
                  <button type="button" className="col-fold" aria-expanded={!folded(s.label)} aria-label={`${s.label} column`} onClick={() => folds.setOpen(s.label, folded(s.label))}>
                    <ChevronRight className="icon" size={16} aria-hidden />
                  </button>
                </div>
                <h2 className={`column-head s-${s.drop}`}>{s.label} <span className="count">{s.total}</span></h2>
                {s.total === 0 && <p className="column-empty">{filtered ? 'No matches in this stage.' : s.empty}</p>}
                <div id={listId}>
                  <ul>{cards.map((j) => <JobCard key={j.id} query={view.query} job={j} named={s.statuses.length > 1} onChange={change} selected={picks.has(j.id)} onPick={picks.toggle} />)}</ul>
                  {mail.length > 0 && (
                    <>
                      <p className="column-note">From your email, not on the board yet</p>
                      <ul onKeyDown={mailPicks.onKeyDown}>{mail.map((r) => <FoundCard key={r.key} query={view.query} rejection={r} selected={mailPicks.has(r.key)} onPick={mailPicks.toggle} />)}</ul>
                    </>
                  )}
                </div>
                <ShowMore listId={listId} total={s.total} expanded={expansion.isExpanded(s.drop)} onToggle={() => expansion.toggle(s.drop)} />
              </section>
            );
          })}
        </div>

        {noResponse.length > 0 && (
          <details
            className="closed"
            open={noResponseOpen}
            onToggle={(e) => {
              // A search opens it without the owner choosing to.
              if (!filtered && e.currentTarget.open !== folds.isOpen('noResponse', false)) folds.setOpen('noResponse', e.currentTarget.open);
            }}
          >
            <summary><ChevronRight className="icon" size={16} aria-hidden />No response <span className="count">{noResponse.length}</span></summary>
            <ul id="board-no-response">{shownNoResponse.map((j) => <JobCard key={j.id} query={view.query} job={j} onChange={change} selected={picks.has(j.id)} onPick={picks.toggle} />)}</ul>
            <ShowMore listId="board-no-response" total={noResponse.length} expanded={expansion.isExpanded('noResponse')} onToggle={() => expansion.toggle('noResponse')} />
          </details>
        )}

        {withdrawn.length > 0 && (
          <details
            className="closed"
            open={withdrawnOpen}
            onToggle={(e) => {
              // A search opens it without the owner choosing to.
              if (!filtered && e.currentTarget.open !== folds.isOpen('withdrawn', false)) folds.setOpen('withdrawn', e.currentTarget.open);
            }}
          >
            <summary><ChevronRight className="icon" size={16} aria-hidden />Withdrawn <span className="count">{withdrawn.length}</span></summary>
            <ul id="board-withdrawn">{shownWithdrawn.map((j) => <JobCard key={j.id} query={view.query} job={j} onChange={change} selected={picks.has(j.id)} onPick={picks.toggle} />)}</ul>
            <ShowMore listId="board-withdrawn" total={withdrawn.length} expanded={expansion.isExpanded('withdrawn')} onToggle={() => expansion.toggle('withdrawn')} />
          </details>
        )}
        </>
        )}
      </div>

      {picks.count > 0 && (
        <SelectionBar label="Selected jobs" count={picks.count} total={jobOrder.length} onSelectAll={picks.selectAll} onClear={picks.clear}>
          {rejecting ? (
            <>
              <span className="bulk-note">Date for Rejected:</span>
              <Button disabled={bulk.busy} onClick={() => moveRejected(false)}>Today</Button>
              <Button disabled={bulk.busy} onClick={() => moveRejected(true)}>No date</Button>
              <Button variant="quiet" disabled={bulk.busy} onClick={() => setRejecting(false)}>Cancel</Button>
            </>
          ) : (
            <>
              <select aria-label="Move selected jobs to" value="" disabled={bulk.busy} onChange={(e) => requestMove(e.target.value as Status)}>
                <option value="" disabled>Move to…</option>
                {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
              <Button disabled={bulk.busy} onClick={() => requestMove('rejected')}>Mark rejected</Button>
              <Button disabled={bulk.busy} onClick={bulk.markNoResponse}>No response</Button>
              {shown.some((j) => picks.has(j.id) && isNoResponse(j)) && (
                <Button disabled={bulk.busy} onClick={bulk.reopenNoResponse}>Reopen</Button>
              )}
              <Button variant="danger" disabled={bulk.busy} onClick={bulk.deleteSelected}>Delete {picks.count}</Button>
            </>
          )}
        </SelectionBar>
      )}
      {mailPicks.count > 0 && (
        <SelectionBar
          label="Selected rejections from your email"
          count={mailPicks.count}
          total={mailOrder.length}
          note={namedMail.length < pickedMail.length ? `${plural(pickedMail.length - namedMail.length, 'one has', 'ones have')} no company name yet. Name them on Home first.` : undefined}
          onSelectAll={mailPicks.selectAll}
          onClear={mailPicks.clear}
        >
          <Button disabled={ignoreMail.busy} onClick={() => ignoreMail.ignore(pickedMail.flatMap((r) => r.ids), pickedMail.length)}>Ignore {mailPicks.count}</Button>
          <Button variant="primary" disabled={addMail.busy || !namedMail.length} onClick={() => addMail.add(namedMail.map((r) => ({ ids: r.ids, company: r.company, role: r.role })), 'Rejected')}>Add {namedMail.length}</Button>
        </SelectionBar>
      )}
    </>
  );
}

interface Pickable {
  selected: boolean;
  onPick: (key: string, range: boolean) => void;
}

/** `named` shows the status in words, for a column that holds more than one. Elsewhere the column's heading says it. */
function JobCard({ job, query, named = false, onChange, selected, onPick }: { job: Card; query: string; named?: boolean; onChange: (job: Card, status: Status) => void } & Pickable) {
  const closed = isNoResponse(job);
  const facts = [
    job.location ? { key: 'place', text: <Highlight text={job.location} query={query} /> } : null,
    job.arrangement ? { key: 'arrangement', text: ARRANGEMENT_LABEL[job.arrangement] } : null,
    job.salary ? { key: 'salary', text: job.salary } : null,
  ].filter((fact) => fact !== null);
  return (
    <li className="card" draggable data-pickable data-selected={selected || undefined} onDragStart={(e) => e.dataTransfer.setData('text/plain', job.id)}>
      <Link href={`/jobs/${job.id}`} draggable={false}>
        <strong>
          {job.favourite && <span className="card-star" role="img" aria-label="Favourite">★</span>}
          <Highlight text={job.company || 'Unknown company'} query={query} />
        </strong>
        <span><Highlight text={job.title || 'Untitled role'} query={query} /></span>
        {(facts.length > 0 || job.tags.length > 0) && (
          <span className="card-meta">
            {facts.map(({ key, text }) => <span key={key}>{text}</span>)}
            {job.tags.map((tag) => <span key={`tag:${tag}`} className="card-tag">{tag}</span>)}
          </span>
        )}
      </Link>
      <div className="card-foot">
        <span className={closed ? 'status-select' : `status-select s-${job.status}`} data-named={named || undefined}
          style={closed ? { '--s': 'var(--text-3)' } as React.CSSProperties : undefined}>
          <select
            aria-label={`Status of ${job.company || job.title || 'Untitled job'}`}
            title="Change status"
            value={closed ? 'no-response' : job.status}
            onChange={(e) => {
              if (e.target.value === 'no-response') return;
              onChange(job, e.target.value as Status);
            }}
          >
            {closed && <option value="no-response">No response</option>}
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </span>
        {job.newReplies > 0 && <span className="new-reply">New reply</span>}
        <span className="when" data-quiet={(job.quiet && job.status === 'applied' && !closed) || undefined}>{job.when}</span>
      </div>
      <PickBox checked={selected} label={`Select ${job.company || job.title || 'job'}`} onPick={(range) => onPick(job.id, range)} />
    </li>
  );
}

function FoundCard({ rejection, query, selected, onPick }: { rejection: FoundRejection; query: string } & Pickable) {
  return (
    <li className="card found-card" data-pickable data-selected={selected || undefined}>
      <div className="found-body">
        <strong><Highlight text={rejection.company || 'Unknown company'} query={query} /></strong>
        <span><Highlight text={rejection.role || rejection.subject} query={query} /></span>
      </div>
      <div className="card-foot">
        <span className="when">{rejection.when}</span>
        <FoundActions rejection={rejection} />
      </div>
      <PickBox checked={selected} label={`Select ${rejection.company || 'application'} from your email`} onPick={(range) => onPick(rejection.key, range)} />
    </li>
  );
}
