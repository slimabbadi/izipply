import { cardOpener, LINKEDIN_JOB_ATTRIBUTES, pickedJobId, readJobCards, readOpenPosting } from './linkedin-highlights';
import type { ListedJob } from './linkedin-highlights';
import { isLinkedInJobsPage, linkedInJobId, OPEN_WAIT } from '@/lib/linkedin-match';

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

/** Where a visible job card is in the window: its key, its top edge and its height, in the page's CSS pixels. */
export type JobPlace = [key: string, top: number, height: number];

export interface PlacesMessage {
  type: 'places';
  /** The window's height and device pixel ratio, which turn a place in the page into one in the panel. */
  height: number;
  ratio: number;
  /** The part of the window the results scroll in: its top and bottom edge. */
  clip: [top: number, bottom: number];
  /** The results are drawn on a light background. */
  light: boolean;
  places: JobPlace[];
}

/** Panel to page: start or stop following where the cards are. */
export interface FollowMessage {
  type: 'follow';
  on: boolean;
}

/** Panel to page: the owner clicked this job in the panel, so open it as a click on its card would. */
export interface OpenMessage {
  type: 'open';
  id: string;
}

/** One name for a listed job on both sides of the port. */
export const jobKey = (job: ListedJob): string => job.id ?? `${job.company}\0${job.title}`;

export type JobsPortMessage =
  | JobsMessage
  | PlacesMessage
  /** The owner clicked this job in LinkedIn's list. */
  | { type: 'picked'; id: string }
  /** The open posting's text changed, so anything read from it earlier may describe the one before. */
  | { type: 'posting' };

/** A posting's own page lists only LinkedIn's suggestions, so it has no results to show. */
const isResultsPage = (url: URL) => isLinkedInJobsPage(url) && !url.pathname.startsWith('/jobs/view/');

/** The column the results scroll in, or undefined when the page itself scrolls. */
function scrollerOf(card: Element): Element | undefined {
  for (let element = card.parentElement; element && element !== document.body; element = element.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
  }
  return undefined;
}

/** Whether the nearest painted background behind `element` is a light one. A page that paints none is white. */
function isLight(element: Element): boolean {
  for (let behind: Element | null = element; behind; behind = behind.parentElement) {
    const [r, g, b, alpha = 1] = getComputedStyle(behind).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    if (b !== undefined && alpha > 0.5) return r! * 0.3 + g! * 0.59 + b * 0.11 > 128;
  }
  return true;
}

/**
 * Reports the job cards on the page, now and whenever they change, without writing to the page. LinkedIn empties
 * cards that scroll out of sight, so a card keeps the text it had for as long as it is in the list; pass the same
 * `seen` each time so that text outlives a connection. It also reports a click on a card, and when the open posting
 * changes: once as its header does and once after the page settles, because the description loads later.
 * While it follows, it also reports where the cards are as the owner scrolls. `open` is the one thing it does to the
 * page: a single click on the card the owner clicked in the panel.
 */
export function watchJobsPage(report: (message: JobsPortMessage) => void, seen = new Map<string, ListedJob>()): {
  follow: (on: boolean) => void;
  open: (id: string) => void;
  stop: () => void;
} {
  let sent: string | undefined;
  let cards = new Map<string, Element>();
  let following = false;
  let frame = 0;
  let scroller: Element | undefined;
  let sentPlaces: string | undefined;
  let openPosting: string | undefined;
  let wanted: string | undefined;
  let clicking = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;

  const settle = () => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      settling = undefined;
      report({ type: 'posting' });
    }, 600);
  };

  function place() {
    frame = 0;
    const places: JobPlace[] = [];
    const [first] = cards.values();
    if (!scroller?.isConnected) scroller = first && scrollerOf(first);
    const column = scroller?.getBoundingClientRect();
    const clip: PlacesMessage['clip'] = [Math.max(0, column?.top ?? 0), Math.min(innerHeight, column?.bottom ?? innerHeight)];
    for (const [key, card] of cards) {
      const { top, height } = card.getBoundingClientRect();
      if (height && top < clip[1] && top + height > clip[0]) places.push([key, top, height]);
    }
    const message: PlacesMessage = { type: 'places', height: innerHeight, ratio: devicePixelRatio, clip, light: !first || isLight(first), places };
    const content = JSON.stringify(message);
    if (content === sentPlaces) return;
    sentPlaces = content;
    report(message);
  }
  const soon = () => { if (following) frame ||= requestAnimationFrame(place); };
  const sizes = new ResizeObserver(soon);

  function read() {
    timer = undefined;
    const page = new URL(location.href);
    const posting = JSON.stringify([linkedInJobId(page.href), readOpenPosting(document, page), document.title]);
    if (posting !== openPosting) {
      openPosting = posting;
      report({ type: 'posting' });
      settle();
    }
    const jobs = new Map<string, ListedJob>();
    const found = new Map<string, Element>();
    let unread = 0;
    const results = isResultsPage(page);
    for (const [element, card] of results ? readJobCards(document, page) : []) {
      const complete = card.title && card.company;
      // Without a company the posting can still be matched by its id, so it is listed by title.
      const job = complete ? card : (card.id && seen.get(card.id)) || (card.title ? card : undefined);
      if (!job) {
        unread++;
        continue;
      }
      if (job.id && complete) seen.set(job.id, job);
      jobs.set(jobKey(job), job);
      if (!found.has(jobKey(job))) found.set(jobKey(job), element);
    }
    for (const [key, element] of cards) if (found.get(key) !== element) sizes.unobserve(element);
    cards = found;
    if (following) for (const element of cards.values()) sizes.observe(element);
    soon();
    const message: JobsMessage = { type: 'jobs', results, jobs: [...jobs.values()], unread };
    const key = JSON.stringify(message);
    if (key !== sent) {
      sent = key;
      report(message);
    }
    clickWanted();
  }

  /** LinkedIn empties cards out of sight and draws them again once scrolled to, so a wanted card can need another read. */
  function clickWanted() {
    const card = wanted && cards.get(wanted);
    const opener = card && cardOpener(card);
    if (!opener) return;
    wanted = undefined;
    clicking = true;
    opener.click();
    clicking = false;
  }

  function open(id: string) {
    clearTimeout(giveUp);
    giveUp = setTimeout(() => { wanted = undefined; }, OPEN_WAIT);
    clearTimeout(timer);
    wanted = undefined;
    read();
    cards.get(id)?.scrollIntoView({ block: 'nearest' });
    wanted = id;
    clickWanted();
  }

  const onClick = (event: Event) => {
    if (clicking) return;
    // The owner's own click on the page comes after the one in the panel, so it wins.
    wanted = undefined;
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

  function follow(on: boolean) {
    if (on === following) return;
    following = on;
    // The results scroll in their own column, and a scroll event doesn't bubble, so this listens on the way down.
    const options = { capture: true, passive: true };
    if (on) {
      document.addEventListener('scroll', soon, options);
      window.addEventListener('resize', soon);
      sentPlaces = undefined;
      for (const element of cards.values()) sizes.observe(element);
      soon();
      return;
    }
    document.removeEventListener('scroll', soon, options);
    window.removeEventListener('resize', soon);
    sizes.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
  }

  const stop = () => {
    follow(false);
    observer.disconnect();
    document.removeEventListener('click', onClick, true);
    clearTimeout(timer);
    clearTimeout(settling);
    clearTimeout(giveUp);
    wanted = undefined;
  };
  return { follow, open, stop };
}
