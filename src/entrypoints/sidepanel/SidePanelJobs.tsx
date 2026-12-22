import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { JOBS_PORT_NAME, jobKey } from '@/content/jobs-in-view';
import type { FollowMessage, JobsMessage, JobsPortMessage, OpenMessage, PlacesMessage } from '@/content/jobs-in-view';
import { jobRows, pickedJob, postingUrl, shortLabel } from '@/lib/jobs-in-view';
import type { JobRow, PageJobs } from '@/lib/jobs-in-view';
import { serverJobLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import { cleanTitle } from '@/lib/text';
import type { Application } from '@/lib/types';
import { Icon } from '@/ui/icons';
import { LinedUpJobs } from './LinedUpJobs';

const openUrl = (url: string) => launch('opening a job', () => browser.tabs.create({ url }));

/** Every job on the results page beside the panel, each with what the owner already knows about it. */
export function SidePanelJobs({ tabId, tabRevision, applications, sync, pickedId, hidden, side, linedUp, onLineUp, onRead, onPick, onPostingChange }: {
  tabId: number;
  /** Changes when the tab navigates: a new document needs the reader again. */
  tabRevision: number;
  applications: Application[];
  sync?: SyncStatus;
  /** The job the owner picked last. */
  pickedId?: string;
  /** The panel shows the picked posting; the list keeps itself up to date meanwhile. */
  hidden: boolean;
  side?: 'left' | 'right';
  /** Draw each job beside its card in the page instead of as a list. */
  linedUp: boolean;
  onLineUp: () => void;
  onRead: (jobs: PageJobs | undefined) => void;
  /** `here` when the owner picked the job in this list rather than on LinkedIn. */
  onPick: (id: string, here: boolean) => void;
  onPostingChange: () => void;
}) {
  const [list, setList] = useState<JobsMessage | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<PlacesMessage | null>(null);
  const [connections, setConnections] = useState(0);
  const [hint, setHint] = useState(false);
  const port = useRef<ReturnType<typeof browser.tabs.connect>>(undefined);
  const handlers = useRef({ onPick, onPostingChange });
  useEffect(() => { handlers.current = { onPick, onPostingChange }; });

  // The connection ends with the document, so a changed address on the same page keeps the one it has.
  useEffect(() => {
    if (port.current) return;
    let open = true;
    launch('reading the jobs on this page', async () => {
      try {
        await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['/content-scripts/jobs.js'] });
        if (!open) return;
        const opened = browser.tabs.connect(tabId, { name: JOBS_PORT_NAME, frameId: 0 });
        port.current = opened;
        setView(null);
        setConnections((count) => count + 1);
        opened.onDisconnect.addListener(() => { if (port.current === opened) port.current = undefined; });
        opened.onMessage.addListener((message: JobsPortMessage) => {
          if (port.current !== opened) return;
          if (message.type === 'picked') handlers.current.onPick(message.id, false);
          else if (message.type === 'posting') handlers.current.onPostingChange();
          else if (message.type === 'places') setView(message);
          else {
            setFailed(false);
            setList(message);
          }
        });
      } catch (error) {
        console.error('izipply: couldn’t read the jobs on this page:', error);
        if (open) setFailed(true);
      }
    });
    return () => { open = false; };
  }, [tabId, tabRevision]);

  const following = linedUp && !hidden;
  useEffect(() => {
    if (connections) port.current?.postMessage({ type: 'follow', on: following } satisfies FollowMessage);
  }, [following, connections]);

  useEffect(() => () => {
    const opened = port.current;
    port.current = undefined;
    opened?.disconnect();
  }, [tabId]);

  const rows = useMemo(() => list && jobRows(list.jobs, applications), [list, applications]);
  const total = failed ? 0 : rows?.length;
  const fresh = rows?.filter((row) => !row.tone).length ?? 0;
  const picked = useMemo(() => {
    const row = pickedId ? rows?.find((item) => item.id === pickedId) : undefined;
    return row && pickedJob(row);
  }, [rows, pickedId]);
  const results = !failed && !!list?.results;
  const ground = view ? view.light ? 'light' : 'dark' : undefined;

  useEffect(() => {
    onRead(total === undefined ? undefined : { total, fresh, picked, results, ground });
  }, [total, fresh, picked, results, ground, onRead]);
  useEffect(() => () => onRead(undefined), [onRead]);

  if (failed) {
    return <p className="side-jobs side-empty" role="alert">Couldn’t read the jobs on this page. Reload it to try again.</p>;
  }
  if (hidden || !list || !rows?.length) return null;
  const boardLink = (row: JobRow) => row.tracked && sync && serverJobLink(sync, row.tracked.id);
  const open = (id: string) => {
    onPick(id, true);
    port.current?.postMessage({ type: 'open', id } satisfies OpenMessage);
  };
  if (linedUp) {
    return view && <LinedUpJobs rows={rows} view={view} boardLink={boardLink} onPick={open} onOpen={openUrl} />;
  }

  return (
    <section className="side-jobs" aria-labelledby="side-jobs-h">
      <div className="side-strip" aria-hidden="true">
        {rows.map((row) => <i key={jobKey(row)} data-tone={row.tone ?? 'new'} />)}
      </div>
      <div className="side-jobs-bar">
        <h2 id="side-jobs-h">{rows.length} on this page</h2>
        {side && (
          <button
            type="button"
            className="btn quiet"
            aria-expanded={side === 'right' ? hint : undefined}
            onClick={() => { onLineUp(); setHint(side === 'right' && !hint); }}
          >
            Line up with LinkedIn’s list
          </button>
        )}
      </div>
      {side === 'right' && hint && (
        <div className="side-line-up-hint" role="status">
          <p>Your notes line up with each job when this panel is on the left. In Chrome’s settings, under <b>Side panel position</b>, set <b>Chrome Panels</b> to <b>Left</b>.</p>
          <button type="button" className="btn" onClick={() => openUrl('chrome://settings/appearance')}>Open Chrome’s settings</button>
        </div>
      )}
      <ul className="side-jobs-list">
        {rows.map((row) => {
          const board = boardLink(row);
          return (
            <li key={jobKey(row)} className="side-job" data-tone={row.tone ?? 'new'}>
              <button type="button" className="side-job-open" disabled={!postingUrl(row)} onClick={() => { if (row.id) open(row.id); }}>
                <span className="side-job-title">{cleanTitle(row.title)}</span>
                <span className="side-job-meta">
                  <span className="side-job-company">{row.company}</span>
                  {row.label && <span className="side-job-label" aria-hidden="true">{shortLabel(row.label)}</span>}
                  <span className="sr-only">{row.label ?? 'New to you'}</span>
                </span>
              </button>
              {board && (
                <button type="button" className="side-job-board" title="Open in izipply" aria-label={`Open ${[row.title, row.company].filter(Boolean).join(' at ')} in izipply`} onClick={() => openUrl(board)}>
                  <Icon name="external" size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {list.unread > 0 && <p className="side-empty">Scroll the results to load {list.unread} more.</p>}
    </section>
  );
}
