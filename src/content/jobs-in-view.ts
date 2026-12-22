import { LINKEDIN_JOB_ATTRIBUTES, pickedJobId, readJobCards, readOpenPosting } from './linkedin-highlights';
import type { ListedJob } from './linkedin-highlights';
import { isLinkedInJobsPage, linkedInJobId } from '@/lib/linkedin-match';

/** The named port the side panel opens to a results page. The page is read only while it is connected. */
export const JOBS_PORT_NAME = 'izipply-jobs';

export interface JobsMessage {
  type: 'jobs';
  jobs: ListedJob[];
  /** False on a posting's own page, whose cards are only LinkedIn's suggestions. */
  results: boolean;
  /** Cards that are on the page but whose text hasn't loaded, because the list hasn't been scrolled to them. */
  unread: number;
}

export type JobsPortMessage =
  | JobsMessage
  /** The owner clicked this job in LinkedIn's list. */
  | { type: 'picked'; id: string }
  /** The open posting's text changed, so anything read from it earlier may describe the one before. */
  | { type: 'posting' };

/** A posting's own page lists only LinkedIn's suggestions, so it has no results to show. */
const isResultsPage = (url: URL) => isLinkedInJobsPage(url) && !url.pathname.startsWith('/jobs/view/');

/**
 * Reports the job cards on the page, now and whenever they change, without writing to the page. LinkedIn empties
 * cards that scroll out of sight, so a card keeps the text it had for as long as it is in the list; pass the same
 * `seen` each time so that text outlives a connection. It also reports a click on a card, and when the open posting
 * changes: once as its header does and once after the page settles, because the description loads later.
 */
export function watchJobsPage(report: (message: JobsPortMessage) => void, seen = new Map<string, ListedJob>()): () => void {
  let sent: string | undefined;
  let open: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;

  const settle = () => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      settling = undefined;
      report({ type: 'posting' });
    }, 600);
  };

  function read() {
    timer = undefined;
    const page = new URL(location.href);
    const posting = JSON.stringify([linkedInJobId(page.href), readOpenPosting(document, page), document.title]);
    if (posting !== open) {
      open = posting;
      report({ type: 'posting' });
      settle();
    }
    const jobs = new Map<string, ListedJob>();
    let unread = 0;
    const results = isResultsPage(page);
    for (const card of results ? readJobCards(document, page) : []) {
      const complete = card.title && card.company;
      // Without a company the posting can still be matched by its id, so it is listed by title.
      const job = complete ? card : (card.id && seen.get(card.id)) || (card.title ? card : undefined);
      if (!job) {
        unread++;
        continue;
      }
      if (job.id && complete) seen.set(job.id, job);
      jobs.set(job.id ?? `${job.company}\0${job.title}`, job);
    }
    const message: JobsMessage = { type: 'jobs', results, jobs: [...jobs.values()], unread };
    const key = JSON.stringify(message);
    if (key === sent) return;
    sent = key;
    report(message);
  }

  const onClick = (event: Event) => {
    const page = new URL(location.href);
    const id = event.target instanceof Element && isResultsPage(page) ? pickedJobId(document, page, event.target) : undefined;
    if (id) report({ type: 'picked', id });
  };
  const observer = new MutationObserver(() => {
    timer ??= setTimeout(read, 100);
    if (settling) settle();
  });
  document.addEventListener('click', onClick, true);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: LINKEDIN_JOB_ATTRIBUTES,
  });
  read();
  return () => {
    observer.disconnect();
    document.removeEventListener('click', onClick, true);
    clearTimeout(timer);
    clearTimeout(settling);
  };
}
