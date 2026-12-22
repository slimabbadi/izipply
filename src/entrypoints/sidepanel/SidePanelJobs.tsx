import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { JOBS_PORT_NAME } from '@/content/jobs-in-view';
import type { JobsMessage, JobsPortMessage } from '@/content/jobs-in-view';
import { jobRows, pickedJob, postingUrl } from '@/lib/jobs-in-view';
import type { PageJobs } from '@/lib/jobs-in-view';
import { serverJobLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import type { Application } from '@/lib/types';

const openUrl = (url: string) => launch('opening a job', () => browser.tabs.create({ url }));

/** Every job on the results page beside the panel, each with what the owner already knows about it. */
export function SidePanelJobs({ tabId, tabRevision, applications, sync, pickedId, hidden, onRead, onPick, onPostingChange }: {
  tabId: number;
  /** Changes when the tab navigates: a new document needs the reader again. */
  tabRevision: number;
  applications: Application[];
  sync?: SyncStatus;
  /** The job the owner picked last. */
  pickedId?: string;
  /** The panel shows the picked posting; the list keeps itself up to date meanwhile. */
  hidden: boolean;
  onRead: (jobs: PageJobs | undefined) => void;
  /** `here` when the owner picked the job in this list rather than on LinkedIn. */
  onPick: (id: string, here: boolean) => void;
  onPostingChange: () => void;
}) {
  const [list, setList] = useState<JobsMessage | null>(null);
  const [failed, setFailed] = useState(false);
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
        opened.onDisconnect.addListener(() => { if (port.current === opened) port.current = undefined; });
        opened.onMessage.addListener((message: JobsPortMessage) => {
          if (port.current !== opened) return;
          if (message.type === 'picked') handlers.current.onPick(message.id, false);
          else if (message.type === 'posting') handlers.current.onPostingChange();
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

  useEffect(() => {
    onRead(total === undefined ? undefined : { total, fresh, picked, results });
  }, [total, fresh, picked, results, onRead]);
  useEffect(() => () => onRead(undefined), [onRead]);

  if (failed) {
    return <p className="side-jobs side-empty" role="alert">Couldn’t read the jobs on this page. Reload it to try again.</p>;
  }
  if (hidden || !list || !rows?.length) return null;

  return (
    <section className="side-jobs" aria-labelledby="side-jobs-h">
      <h2 id="side-jobs-h" className="side-head">
        On this page
        <span className="n">{rows.length}</span>
      </h2>
      <ul className="side-jobs-list">
        {rows.map((row) => {
          const board = row.tracked && sync && serverJobLink(sync, row.tracked.id);
          return (
            <li key={row.id ?? `${row.company} ${row.title}`} className="side-job" data-tone={row.tone ?? 'new'}>
              <button type="button" className="side-job-open" disabled={!postingUrl(row)} onClick={() => { if (row.id) onPick(row.id, true); }}>
                <span className="side-job-title">{row.title}</span>
                {row.company && <span className="side-job-company">{row.company}</span>}
              </button>
              <p className="side-job-state">
                <span className="side-job-label">{row.label ?? 'New to you'}</span>
                {board && (
                  <button type="button" className="side-job-board" aria-label={`Open ${[row.title, row.company].filter(Boolean).join(' at ')} in izipply`} onClick={() => openUrl(board)}>
                    Open in izipply
                  </button>
                )}
              </p>
            </li>
          );
        })}
      </ul>
      {list.unread > 0 && <p className="side-empty">Scroll the results to load {list.unread} more.</p>}
    </section>
  );
}
