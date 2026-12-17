import type { CSSProperties } from 'react';
import { lazy, useEffect, useMemo, useState } from 'react';
import type { Application, Status } from '@/lib/types';
import { STATUS_LABEL } from '@/lib/types';
import { applicationStreak, relativeDay, sentSince, startOfDay, startOfWeek } from '@/lib/dates';
import { undoApplication } from '@/lib/store';
import { launch } from '@/lib/tasks';
import { isUnreachable, serverJobLink, serverLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { DEFAULT_JOB_SORT, sortItems } from '@/lib/list-view';
import { NAV_JOBS, OPEN_BOARD_IN_IZIPPLY, OPEN_IN_IZIPPLY, stageLabel } from '@/lib/vocab';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { statusColor } from '@/ui/status';
import type { StoreData } from '@/ui/useStore';
import { VariantStats } from './VariantStats';
import { SectionGroup } from './SectionGroup';

const LocalBoard = lazy(() => import('./LocalBoard').then((module) => ({ default: module.LocalBoard })));
const AppDrawer = lazy(() => import('./AppDrawer').then((module) => ({ default: module.AppDrawer })));

/**
 * With sync on and the server reachable, the web board owns the jobs list. This is the short version kept here:
 * what each job is and where it stands, with a link to its page on the server.
 */
function CompactJobs({ apps, sync, onOpen, onAdd }: {
  apps: Application[]; sync: SyncStatus; onOpen: (id: string) => void; onAdd: () => void;
}) {
  const board = serverLink(sync, '/board');
  return (
    <section className="section-group compact-jobs" aria-labelledby="compact-jobs-h">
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

function BoardLoading() {
  return (
    <div className="empty" role="status" aria-busy="true">
      <p className="muted">Loading the local board…</p>
    </div>
  );
}

export function DrawerLoading({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Loading job" aria-busy="true">
        <div className="drawer-head">
          <h2>Loading…</h2>
          <div className="drawer-head-actions">
            <button className="btn quiet" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="drawer-body">
          <p className="muted small" role="status">Loading job details…</p>
        </div>
      </div>
    </div>
  );
}

export function Applications({ data, sync }: { data: StoreData; sync?: SyncStatus }) {
  const { applications, settings } = data;
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  // The latest status change in this browser, with the Undo the change made here can offer.
  const [notice, setNotice] = useState<{ text: string; undo?: () => Promise<void>; failed?: boolean } | null>(null);
  const [failure, setFailure] = useState('');
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    // A failure stays until it is dismissed, so it can't vanish before it is read.
    if (!notice || notice.failed) return;
    const timer = setTimeout(() => setNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(''), 10_000);
    return () => clearTimeout(timer);
  }, [failure]);

  const nameOf = (app: Application) => app.company || app.title || 'The job';

  /** The toast for a change that has already been saved, wherever it was made. */
  function announce(app: Application, status: Status) {
    const name = nameOf(app);
    const back = app.status;
    setNotice({
      text: back !== status
        ? `${name} moved to ${STATUS_LABEL[status]}. Undo back to ${STATUS_LABEL[back]}.`
        : `${name} moved to ${STATUS_LABEL[status]}.`,
      undo: back !== status ? async () => {
        setUndoing(true);
        try {
          const undone = await undoApplication({ id: app.id, expected: status });
          setNotice({
            text: undone
              ? `${name} is back in ${STATUS_LABEL[undone.status]}.`
              : 'That change can’t be undone any more: the status has moved on since.',
            failed: !undone,
          });
        } catch {
          setNotice({ text: 'That change wasn’t taken back. Try again.', failed: true });
        } finally {
          setUndoing(false);
        }
      } : undefined,
    });
  }

  const week = sentSince(applications, startOfWeek());
  const today = sentSince(applications, startOfDay());
  const streak = applicationStreak(applications);

  // The compact list has no filter controls, so a saved list filter must not hide jobs from it.
  const compactApps = useMemo(() => {
    const rows = [...applications].sort((a, b) => b.updatedAt - a.updatedAt);
    return sortItems(rows, DEFAULT_JOB_SORT);
  }, [applications]);

  const serverOn = !!sync && !!serverLink(sync, '/board');
  const unreachable = !!sync && isUnreachable(sync);
  // The web board owns the list while the server answers. Offline or unreachable, the full board stays here.
  const compact = serverOn && !unreachable;
  const open = openId === 'new' ? null : applications.find((a) => a.id === openId);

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
          {streak.days > 0 && (
            <div className="stat">
              <dt>Streak</dt>
              <dd>
                {streak.days}
                <span>
                  {streak.days === 1 ? 'day' : 'days'}
                  {streak.extendedToday ? ' in a row' : ', send one today to keep it'}
                </span>
              </dd>
            </div>
          )}
        </dl>
      </header>

      {applications.length > 0 && (
        <SectionGroup title="Résumé outcomes" description="Replies by résumé variant.">
          <VariantStats applications={applications} variants={data.variants ?? []} links={data.variantLinks ?? {}} />
        </SectionGroup>
      )}

      {compact && sync ? (
        <CompactJobs apps={compactApps} sync={sync} onOpen={setOpenId} onAdd={() => setOpenId('new')} />
      ) : (
        <SectionGroup title="Board & list" description="Drag stages, or search in List.">
          {unreachable && (
            <p className="hint" role="status">
              Couldn’t reach your server, so this is the copy saved in this browser.
            </p>
          )}
          <LazyBoundary fallback={<BoardLoading />}>
            <LocalBoard data={data} onOpen={setOpenId} onStatusChanged={announce} onNotice={setNotice} onFailure={setFailure} />
          </LazyBoundary>
        </SectionGroup>
      )}

      {(openId === 'new' || open) && (
        <LazyBoundary
          key={openId}
          drawer
          onClose={() => setOpenId(null)}
          fallback={<DrawerLoading onClose={() => setOpenId(null)} />}
        >
          <AppDrawer
            key={openId}
            app={open ?? null}
            others={applications}
            resumeText={data.resumeText}
            variants={data.variants ?? []}
            link={open ? (data.variantLinks ?? {})[open.id] : undefined}
            sync={sync}
            onStatusChanged={announce}
            onUndone={(name, status) => setNotice({ text: `${name} is back in ${STATUS_LABEL[status]}.` })}
            onClose={() => setOpenId(null)}
          />
        </LazyBoundary>
      )}

      <div role="status" className="toast-area">
        {failure && <div className="toast failed">{failure}</div>}
        {notice && (
          <div className="toast">
            {notice.text}
            {notice.undo && (
              <button
                type="button"
                disabled={undoing}
                onClick={() => launch('undoing the status change', async () => {
                  const undo = notice.undo;
                  setNotice(null);
                  try {
                    await undo?.();
                  } catch {
                    setNotice({ text: 'That change wasn’t taken back. Try again.', failed: true });
                  }
                })}
              >
                {undoing ? 'Undoing…' : 'Undo'}
              </button>
            )}
            {notice.failed && (
              <button type="button" onClick={() => setNotice(null)}>Dismiss</button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
