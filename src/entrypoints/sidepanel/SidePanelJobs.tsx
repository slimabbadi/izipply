import { useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { JOBS_PORT_NAME } from '@/content/jobs-in-view';
import type { JobsMessage } from '@/content/jobs-in-view';
import { jobRows, postingUrl } from '@/lib/jobs-in-view';
import { serverJobLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import type { Application } from '@/lib/types';
import type { JobsCount } from '@/lib/next-step';

const openUrl = (url: string) => launch('opening a job', () => browser.tabs.create({ url }));

/** Every job on the results page beside the panel, each with what the owner already knows about it. */
export function SidePanelJobs({ tabId, tabRevision, applications, sync, onCount }: {
  tabId: number;
  /** Changes when the tab navigates: a new document needs the reader again. */
  tabRevision: number;
  applications: Application[];
  sync?: SyncStatus;
  onCount: (count: JobsCount | undefined) => void;
}) {
  const [list, setList] = useState<JobsMessage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let open = true;
    let port: ReturnType<typeof browser.tabs.connect> | undefined;
    launch('reading the jobs on this page', async () => {
      try {
        await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['/content-scripts/jobs.js'] });
        if (!open) return;
        port = browser.tabs.connect(tabId, { name: JOBS_PORT_NAME, frameId: 0 });
        port.onMessage.addListener((message: JobsMessage) => {
          if (!open || message.type !== 'jobs') return;
          setFailed(false);
          setList(message);
        });
      } catch (error) {
        console.error('izipply: couldn’t read the jobs on this page:', error);
        if (open) setFailed(true);
      }
    });
    return () => {
      open = false;
      port?.disconnect();
    };
  }, [tabId, tabRevision]);

  const rows = useMemo(() => list && jobRows(list.jobs, applications), [list, applications]);
  const total = rows?.length;
  const fresh = rows?.filter((row) => !row.tone).length;

  useEffect(() => {
    onCount(total === undefined || fresh === undefined ? undefined : { total, fresh });
    return () => onCount(undefined);
  }, [total, fresh, onCount]);

  if (failed) {
    return <p className="side-jobs side-empty" role="alert">Couldn’t read the jobs on this page. Reload it to try again.</p>;
  }
  if (!list || !rows?.length) return null;
  return (
    <section className="side-jobs" aria-labelledby="side-jobs-h">
      <h2 id="side-jobs-h" className="side-head">
        On this page
        <span className="n">{rows.length}</span>
      </h2>
      <ul className="side-jobs-list">
        {rows.map((row) => {
          const posting = postingUrl(row);
          const board = row.tracked && sync && serverJobLink(sync, row.tracked.id);
          return (
            <li key={row.id ?? `${row.company} ${row.title}`} className="side-job" data-tone={row.tone ?? 'new'}>
              <button type="button" className="side-job-open" disabled={!posting} onClick={() => { if (posting) openUrl(posting); }}>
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
