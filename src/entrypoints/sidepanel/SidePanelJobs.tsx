import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { JOBS_PORT_NAME, jobKey } from '@/content/jobs-in-view';
import type { FollowMessage, JobsMessage, JobsPortMessage, OpenMessage, PlacesMessage } from '@/content/jobs-in-view';
import { jobRows, pickedJob, postingUrl } from '@/lib/jobs-in-view';
import type { JobRow, PageJobs } from '@/lib/jobs-in-view';
import { serverJobLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import { cleanTitle } from '@/lib/text';
import type { Application } from '@/lib/types';
import { Icon } from '@/ui/icons';
import type { IconName } from '@/ui/icons';
import { LinedUpJobs } from './LinedUpJobs';

const openUrl = (url: string) => launch('opening a job', () => browser.tabs.create({ url }));

const TONE_ICON: Record<NonNullable<JobRow['tone']> | 'new', IconName> = {
  new: 'fresh', saved: 'save', filled: 'note', applied: 'send', interviewing: 'chat', offer: 'check', rejected: 'close', withdrawn: 'undo', company: 'swap',
};

const FILTERS = [
  ['All', () => true],
  ['New', (row: JobRow) => !row.tone],
  ['Known', (row: JobRow) => !!row.tone],
] as const;
type Filter = (typeof FILTERS)[number][0];

/**
 * Every job on the results page beside the panel, each with what the owner already knows about it. The job the owner
 * picked opens in its place in the list.
 */
export function SidePanelJobs({ tabId, tabRevision, applications, sync, pickedId, open: isOpen, slot, matching, lineUpHint, onRead, onPick, onPostingChange }: {
  tabId: number;
  /** Changes when the tab navigates: a new document needs the reader again. */
  tabRevision: number;
  applications: Application[];
  sync?: SyncStatus;
  /** The job the owner picked last. */
  pickedId?: string;
  /** The picked job is open. */
  open: boolean;
  /** Takes the element the open job is drawn in. */
  slot: (element: HTMLElement | null) => void;
  /** Draw each job beside its card in the page instead of as a list. An open job then takes the whole panel. */
  matching: boolean;
  /** The owner asked to line up, but the panel is on the side of the window where it can't. */
  lineUpHint: boolean;
  onRead: (jobs: PageJobs | undefined) => void;
  /** `here` when the owner picked the job in this list rather than on LinkedIn. */
  onPick: (id: string, here: boolean) => void;
  onPostingChange: () => void;
}) {
  const [list, setList] = useState<JobsMessage | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<PlacesMessage | null>(null);
  const [connections, setConnections] = useState(0);
  const [filter, setFilter] = useState<Filter>('All');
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

  const following = matching && !isOpen;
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

  // Closing the open job removes the button that did it, so the keyboard continues from that job's row.
  const listRef = useRef<HTMLUListElement>(null);
  const openKey = isOpen && !matching ? pickedId : undefined;
  const wasOpen = useRef<string>(undefined);
  useLayoutEffect(() => {
    const closed = openKey ? undefined : wasOpen.current;
    wasOpen.current = openKey;
    if (!closed || document.activeElement !== document.body) return;
    listRef.current?.querySelector<HTMLElement>(`[data-job='${CSS.escape(closed)}']`)?.focus();
  }, [openKey]);

  if (failed) {
    return <p className="side-jobs side-empty" role="alert">Couldn’t read the jobs on this page. Reload it to try again.</p>;
  }
  if (!list || !rows?.length) return null;
  const boardLink = (row: JobRow) => row.tracked && sync && serverJobLink(sync, row.tracked.id);
  const open = (id: string) => {
    onPick(id, true);
    port.current?.postMessage({ type: 'open', id } satisfies OpenMessage);
  };
  if (matching) {
    return isOpen ? null : view && <LinedUpJobs rows={rows} view={view} boardLink={boardLink} onPick={open} onOpen={openUrl} />;
  }

  const counts = FILTERS.map(([name, matches]) => ({ name, matches, count: rows.filter(matches).length }));
  const chosen = counts.find(({ name, count }) => name === filter && count) ?? counts[0]!;
  // The open job stays where it is, also when saving it takes it out of the chosen ones.
  const shown = rows.filter((row) => chosen.matches(row) || (openKey && row.id === openKey));
  const opened = <div className="side-open" ref={slot} />;
  return (
    <section className="side-jobs" aria-label="Jobs on this page">
      <div className="side-jobs-top">
        <div className="side-strip" aria-hidden="true">
          {rows.map((row) => <i key={jobKey(row)} data-tone={row.tone ?? 'new'} data-open={(openKey && row.id === openKey) || undefined} />)}
        </div>
        <div className="side-filter" role="group" aria-label="Show jobs">
          {counts.map(({ name, count }) => (
            <button key={name} type="button" aria-pressed={name === chosen.name} disabled={!count} onClick={() => setFilter(name)}>
              {name} <span>{count}</span>
            </button>
          ))}
        </div>
      </div>
      {lineUpHint && (
        <div className="side-line-up-hint" role="status">
          <p>Your notes line up with each job when this panel is on the left. In Chrome’s settings, under <b>Side panel position</b>, set <b>Chrome Panels</b> to <b>Left</b>.</p>
          <button type="button" className="btn" onClick={() => openUrl('chrome://settings/appearance')}>Open Chrome’s settings</button>
        </div>
      )}
      <ul className="side-jobs-list" ref={listRef}>
        {openKey && !shown.some((row) => row.id === openKey) && <li>{opened}</li>}
        {shown.map((row) => (
          <li key={jobKey(row)} className="side-job" data-tone={row.tone ?? 'new'}>
            {openKey && row.id === openKey ? opened : (
              <button type="button" className="side-job-open" data-job={row.id} aria-expanded="false" disabled={!postingUrl(row)} onClick={() => { if (row.id) open(row.id); }}>
                <span className="side-job-meta">
                  <span className="side-job-label"><Icon name={TONE_ICON[row.tone ?? 'new']} size={14} />{row.line ?? 'New'}</span>
                  <span className="side-job-company">{row.company}</span>
                </span>
                <span className="side-job-title">{cleanTitle(row.title)}</span>
                <Icon name="chevron" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {list.unread > 0 && <p className="side-empty">Scroll the results to load {list.unread} more.</p>}
    </section>
  );
}
