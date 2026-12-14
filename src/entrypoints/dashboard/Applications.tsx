import type { CSSProperties } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { Application, Status } from '@/lib/types';
import { STATUS_LABEL, STATUSES } from '@/lib/types';
import { relativeDay, sentSince, startOfDay, startOfWeek } from '@/lib/dates';
import { updateApplication } from '@/lib/store';
import { launch } from '@/lib/tasks';
import { applicationsCsv, downloadText } from '@/lib/backup';
import { readStorage, writeStorage } from '@/lib/safe-storage';
import { isUnreachable, serverJobLink, serverLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import {
  DEFAULT_JOB_SORT, JOB_SORT_CHOICES, describeFilters, filterItems, hasFilters, jobListView, jobSort, lastActivityAt, safePostingUrl,
  selectionOrder, sortItems, sourceLabel,
} from '@/lib/list-view';
import { readWithdrawnOpen, writeWithdrawnOpen } from '@/lib/fold';
import { NAV_JOBS, OPEN_BOARD_IN_IZIPPLY, OPEN_IN_IZIPPLY, STAGES, stageLabel } from '@/lib/vocab';
import { Highlight, ListControls, listOptions } from '@/ui/ListControls';
import { Icon } from '@/ui/icons';
import { useListView } from './useListView';
import { PickBox } from '@/ui/Bulk';
import { statusColor } from '@/ui/status';
import { useSelection } from '@/ui/useSelection';
import type { Selection } from '@/ui/useSelection';
import type { StoreData } from '@/ui/useStore';
import { AppDrawer } from './AppDrawer';
import { ApplicationsBulk } from './ApplicationsBulk';

type View = 'board' | 'list';

/** The terms and the requirement count, when the posting gave them. */
function cues(app: Application): string {
  const requirements = app.requirements?.length;
  return [
    app.companyMeta?.workMode,
    app.companyMeta?.salary,
    requirements ? `${requirements} ${requirements === 1 ? 'requirement' : 'requirements'}` : '',
  ].filter(Boolean).join(', ');
}

/**
 * With sync on and the server reachable, the web board owns the jobs list. This is the short version kept here:
 * what each job is and where it stands, with a link to its page on the server.
 */
function CompactJobs({ apps, sync, onOpen, onAdd }: {
  apps: Application[]; sync: SyncStatus; onOpen: (id: string) => void; onAdd: () => void;
}) {
  const board = serverLink(sync, '/board');
  return (
    <section className="compact-jobs" aria-labelledby="compact-jobs-h">
      <div className="compact-head">
        <div>
          <h2 id="compact-jobs-h">Your jobs live in izipply</h2>
          <p className="muted small">Track, move and review them on your server. This is a short copy of the list.</p>
        </div>
        <div className="compact-actions">
          <button className="btn" type="button" onClick={onAdd}>Add job</button>
          {board && <a className="btn primary" href={board} target="_blank" rel="noreferrer noopener">{OPEN_BOARD_IN_IZIPPLY}</a>}
        </div>
      </div>
      {apps.length === 0 ? (
        <p className="muted">No jobs yet. Jobs you record in this browser show up here and on your server.</p>
      ) : (
        <ul className="compact-list">
          {apps.map((a) => {
            const href = serverJobLink(sync, a.id);
            return (
              <li key={a.id} className="compact-row">
                <button type="button" className="linklike compact-company" onClick={() => onOpen(a.id)}>
                  {a.company || 'Unknown company'}
                </button>
                <span className="compact-role">{a.title || 'Untitled role'}</span>
                <span className="compact-stage" style={{ '--s': statusColor(a.status) } as CSSProperties}>
                  <span className="dot" aria-hidden="true" />{stageLabel(a.status)}
                </span>
                <span className="compact-date">{a.appliedAt ? relativeDay(a.appliedAt) : ''}</span>
                {href ? (
                  <a className="compact-link" href={href} target="_blank" rel="noreferrer noopener">
                    {OPEN_IN_IZIPPLY}<span className="sr-only"> for {a.company || a.title || 'this job'}</span>
                  </a>
                ) : (
                  <span className="compact-link muted">Waiting to sync</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function Applications({ data, sync }: { data: StoreData; sync?: SyncStatus }) {
  const { applications, settings } = data;
  const { view: stored, update, failed } = useListView('applications');
  const filters = useMemo(() => jobListView(stored), [stored]);
  const [view, setView] = useState<View>(() => (readStorage('local', 'jobfill:view') as View) || 'board');
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const [exported, setExported] = useState('');
  const [moveProblem, setMoveProblem] = useState('');
  const [withdrawnOpen, setWithdrawnOpen] = useState(readWithdrawnOpen);

  const week = sentSince(applications, startOfWeek());
  const today = sentSince(applications, startOfDay());

  const visible = useMemo(() => {
    // Newest activity first, so jobs with the same applied date (or none yet) keep a stable, useful order.
    const rows = filterItems(applications, filters).sort((a, b) => b.updatedAt - a.updatedAt);
    return sortItems(rows, jobSort(filters));
  }, [applications, filters]);

  // The compact list has no filter controls, so a saved list filter must not hide jobs from it.
  const compactApps = useMemo(() => {
    const rows = [...applications].sort((a, b) => b.updatedAt - a.updatedAt);
    return sortItems(rows, DEFAULT_JOB_SORT);
  }, [applications]);

  const serverOn = !!sync && !!serverLink(sync, '/board');
  const unreachable = !!sync && isUnreachable(sync);
  // The web board owns the list while the server answers. Offline or unreachable, the full board stays here.
  const compact = serverOn && !unreachable;
  const listed = useMemo(() => view === 'list' && !compact ? selectionOrder(visible, withdrawnOpen) : [],
    [view, visible, compact, withdrawnOpen]);
  const picks = useSelection('applications', listed);

  const switchView = (v: View) => {
    setView(v);
    writeStorage('local', 'jobfill:view', v);
  };

  const changeWithdrawnOpen = (next: boolean) => {
    setWithdrawnOpen(next);
    writeWithdrawnOpen(next);
  };

  const open = openId === 'new' ? null : applications.find((a) => a.id === openId);

  /** A status change from the board or the list. A rejected write leaves the job where it was. */
  function moveJob(jobId: string, status: Status) {
    setMoveProblem('');
    updateApplication(jobId, { status }).catch((error) => {
      console.error('izipply: could not move the job:', error);
      setMoveProblem('Couldn’t move that job. It is still where it was. Try again.');
    });
  }

  // A new filter makes the old export note misleading.
  useEffect(() => setExported(''), [filters]);

  function exportCsv() {
    const summary = describeFilters(filters);
    const rows = visible;
    downloadText(
      applicationsCsv(rows),
      hasFilters(filters) ? 'jobfill-applications-filtered.csv' : 'jobfill-applications.csv',
      'text/csv',
    );
    setExported(`Exported ${rows.length} ${rows.length === 1 ? 'job' : 'jobs'}${summary ? ` matching ${summary}` : ''}.`);
  }

  const list = (
    <>
      <ListControls label="Search jobs" placeholder="Search company, role, location, URL" view={filters} update={update}
        count={visible.length} total={applications.length} noun="jobs" dates={['applied', 'activity']}
        statuses={STATUSES} sources={listOptions(applications.map((a) => sourceLabel(a.source)))}
        companies={listOptions(applications.map((a) => a.company))} sorts={JOB_SORT_CHOICES}
        defaultSort="Newest applied" flags={['unnamed']}>
        <div className="toolbar-actions">
          <div className="segmented" role="group" aria-label="View">
            {(['board', 'list'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => switchView(v)}>
                {v === 'board' ? 'Board' : 'List'}
              </button>
            ))}
          </div>
          <button className="btn" type="button" disabled={!visible.length} onClick={exportCsv}
            title="Download the jobs shown here as a spreadsheet (CSV)">
            Export CSV
          </button>
          <button className="btn primary" type="button" onClick={() => setOpenId('new')}>
            Add job
          </button>
        </div>
      </ListControls>
      {applications.length > 0 && (
        <p className="hint">
          Last activity is when you last saved or moved a job in this browser. Email replies aren’t kept here, so they don’t count.
        </p>
      )}
      {exported && <p className="form-message" role="status">{exported}</p>}
      {moveProblem && <p className="problem" role="status">{moveProblem}</p>}
      {failed && <p className="problem" role="status">Couldn’t save your list settings in this browser.</p>}

      {applications.length === 0 ? (
        <div className="empty">
          <h2>No jobs yet</h2>
          <p className="muted">
            {!Object.values(data.profile).some((value) => value.trim()) && (
              <><a href="#profile">Set up your profile</a> to fill forms faster. </>
            )}
            Press <kbd>Alt+Shift+F</kbd> on an application form, or use <strong>Fill this form</strong> in the toolbar popup.
            When you submit, izipply logs the application here.
          </p>
          <button className="btn" type="button" onClick={() => setOpenId('new')}>
            Add a job by link
          </button>
        </div>
      ) : visible.length === 0 ? null : view === 'board' ? (
        <Board
          query={filters.query}
          filtered={hasFilters(filters)}
          apps={visible}
          onOpen={setOpenId}
          onMove={moveJob}
          withdrawnOpen={withdrawnOpen}
          onWithdrawnOpen={changeWithdrawnOpen}
        />
      ) : (
        <List
          query={filters.query}
          apps={visible}
          onMove={moveJob}
          onOpen={setOpenId}
          picks={picks}
          withdrawnOpen={withdrawnOpen}
          onWithdrawnOpen={changeWithdrawnOpen}
        />
      )}
      <ApplicationsBulk apps={applications} picks={picks} total={listed.length} />
    </>
  );

  return (
    <>
      <header className="week">
        <div>
          <h1>{NAV_JOBS}</h1>
          <p className="muted">
            {applications.length
              ? `${applications.length} ${applications.length === 1 ? 'job' : 'jobs'} tracked, ${sentSince(applications, 0)} sent in total.`
              : 'Jobs you apply to show up here on their own.'}
          </p>
        </div>
        <dl className="stats">
          <div className="stat">
            <dt>Sent this week</dt>
            <dd>{week}</dd>
          </div>
          <div className="stat">
            <dt>Today</dt>
            <dd>
              {today}
              <span>of {settings.dailyGoal}</span>
            </dd>
          </div>
        </dl>
      </header>

      {compact && sync ? (
        <CompactJobs apps={compactApps} sync={sync} onOpen={setOpenId} onAdd={() => setOpenId('new')} />
      ) : (
        <>
          {unreachable && (
            <p className="hint" role="status">
              Couldn’t reach your server, so this is the copy saved in this browser.
            </p>
          )}
          {list}
        </>
      )}

      {(openId === 'new' || open) && <AppDrawer key={openId} app={open ?? null} resumeText={data.resumeText} sync={sync} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Board({ apps, onOpen, onMove, query, filtered, withdrawnOpen, onWithdrawnOpen }: {
  query: string; filtered: boolean; apps: Application[]; onOpen: (id: string) => void; onMove: (id: string, status: Status) => void;
  withdrawnOpen: boolean; onWithdrawnOpen: (open: boolean) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const withdrawn = apps.filter((a) => a.status === 'withdrawn');
  // A search opens the fold, so a matching withdrawn job is never hidden.
  const foldOpen = filtered || withdrawnOpen;

  const card = (a: Application, tag?: Status) => (
    <li key={a.id}>
      <button
        type="button"
        className="card"
        draggable
        onDragStart={(e) => e.dataTransfer.setData('text/plain', a.id)}
        onClick={() => onOpen(a.id)}
      >
        <span className="card-company"><Highlight text={a.company || 'Unknown company'} query={query} /></span>
        <span className="card-title"><Highlight text={a.title || 'Untitled role'} query={query} /></span>
        {(a.location || a.source) && (
          <span className="card-meta">
            <Highlight text={[a.location, a.source].filter(Boolean).join(', ')} query={query} />
          </span>
        )}
        {cues(a) && <span className="card-cues">{cues(a)}</span>}
        {tag && (
          <span className="card-state" style={{ '--s': statusColor(tag) } as CSSProperties}>
            <span className="dot" aria-hidden="true" />{STATUS_LABEL[tag]}
          </span>
        )}
        <span className="card-when">
          last activity {relativeDay(lastActivityAt(a) ?? a.createdAt).toLowerCase()}
        </span>
      </button>
    </li>
  );

  return (
    <>
      <div className="board">
        {STAGES.map((stage) => {
          const column = apps.filter((a) => stage.statuses.includes(a.status));
          return (
            <section
              key={stage.label}
              className="column"
              data-over={over === stage.label || undefined}
              aria-label={stage.label}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(stage.label);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const job = apps.find((a) => a.id === e.dataTransfer.getData('text/plain'));
                // A job already in this column keeps its status, so a filled job dropped on To send stays filled.
                if (job && !stage.statuses.includes(job.status)) onMove(job.id, stage.drop);
              }}
            >
              <h2 className="column-head">
                <span className="dot" style={{ background: statusColor(stage.drop) }} />
                {stage.label}
                <span className="count">{column.length}</span>
              </h2>
              {column.length === 0 ? (
                <p className="column-empty">
                  {filtered ? 'No matches in this stage.' : stage.drop === 'rejected' ? 'Rejected jobs.' : stage.empty}
                </p>
              ) : (
                <ul>{column.map((a) => card(a, stage.statuses.length > 1 ? a.status : undefined))}</ul>
              )}
            </section>
          );
        })}
      </div>
      {withdrawn.length > 0 && (
        <section className="closed" aria-label="Withdrawn">
          <button type="button" className="fold-toggle" aria-expanded={foldOpen} disabled={filtered}
            onClick={() => onWithdrawnOpen(!withdrawnOpen)}>
            <Icon name="chevron" />
            {STATUS_LABEL.withdrawn} <span className="count">{withdrawn.length}</span>
          </button>
          {foldOpen && <ul className="closed-cards">{withdrawn.map((a) => card(a))}</ul>}
        </section>
      )}
    </>
  );
}

function List({
  apps, onOpen, onMove, picks, query, withdrawnOpen, onWithdrawnOpen,
}: {
  query: string;
  apps: Application[];
  onOpen: (id: string) => void;
  onMove: (id: string, status: Status) => void;
  picks: Selection;
  withdrawnOpen: boolean;
  onWithdrawnOpen: (open: boolean) => void;
}) {
  // Selection follows what is visible: folded Withdrawn rows are not part of select-all or ranges.
  const selectable = selectionOrder(apps, withdrawnOpen);
  const all = selectable.length > 0 && selectable.every((id) => picks.has(id));
  const [copied, setCopied] = useState('');
  const [copyFailed, setCopyFailed] = useState('');

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyFailed('');
      setCopied(id);
    } catch {
      setCopied('');
      setCopyFailed(id);
    }
  }

  const active = apps.filter((a) => a.status !== 'withdrawn');
  const withdrawn = apps.filter((a) => a.status === 'withdrawn');

  function row(a: Application) {
    const url = safePostingUrl(a.url);
    const label = a.company || a.title || 'this job';
    return (
      <tr key={a.id} data-selected={picks.has(a.id) || undefined}>
        <td className="pick-col">
          <PickBox checked={picks.has(a.id)} label={`Select ${label}`} onPick={(range) => picks.toggle(a.id, range)} />
        </td>
        <td>
          <button type="button" className="linklike" onClick={() => onOpen(a.id)}>
            <Highlight text={a.company || 'Unknown company'} query={query} />
          </button>
        </td>
        <td>
          <Highlight text={a.title} query={query} />
          {cues(a) && <span className="card-cues">{cues(a)}</span>}
        </td>
        <td><Highlight text={a.location} query={query} /></td>
        <td>
          <span className="status-select" style={{ '--s': statusColor(a.status) } as CSSProperties}>
            <select
              aria-label={`Status for ${a.company}`}
              value={a.status}
              onChange={(e) => onMove(a.id, e.target.value as Status)}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </span>
        </td>
        <td className="nowrap">{a.appliedAt ? relativeDay(a.appliedAt) : ''}</td>
        <td className="nowrap">{relativeDay(lastActivityAt(a) ?? a.createdAt)}</td>
        <td>{a.source}</td>
        <td className="nowrap">
          {url && (
            <span className="row-actions">
              <a href={url} target="_blank" rel="noreferrer noopener" aria-label={`Open posting for ${label}`}>
                Open
              </a>
              <button type="button" className="linklike" onClick={() => launch('copying the posting URL', () => copy(a.id, url))}
                aria-label={`Copy posting URL for ${label}`}>
                {copied === a.id ? 'Copied' : copyFailed === a.id ? 'Copy failed' : 'Copy'}
              </button>
            </span>
          )}
        </td>
      </tr>
    );
  }

  return (
    <div className="table-wrap" onKeyDown={picks.onKeyDown}>
      <p className="sr-only" role="status">
        {copied ? 'Copied posting URL.' : copyFailed ? 'Couldn’t copy the posting URL.' : ''}
      </p>
      <table className="table">
        <thead>
          <tr>
            <th className="pick-col">
              <PickBox checked={all} partly={picks.count > 0} label="Select all shown jobs" onPick={() => (all ? picks.clear() : picks.selectAll())} />
            </th>
            <th>Company</th>
            <th>Role</th>
            <th>Location</th>
            <th>Status</th>
            <th>Applied</th>
            <th>Last activity</th>
            <th>Source</th>
            <th>Posting</th>
          </tr>
        </thead>
        <tbody>{active.map(row)}</tbody>
        {withdrawn.length > 0 && (
          <>
            <tbody className="fold-row">
              <tr>
                <td colSpan={9}>
                  <button
                    type="button"
                    className="fold-toggle"
                    aria-expanded={withdrawnOpen}
                    onClick={() => onWithdrawnOpen(!withdrawnOpen)}
                  >
                    <Icon name="chevron" />
                    Withdrawn ({withdrawn.length})
                  </button>
                </td>
              </tr>
            </tbody>
            {/* One table keeps the withdrawn columns aligned with the rows above. */}
            {withdrawnOpen && <tbody className="fold-body">{withdrawn.map(row)}</tbody>}
          </>
        )}
      </table>
    </div>
  );
}
