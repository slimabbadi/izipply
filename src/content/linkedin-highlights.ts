import { linkedInJobId, postingNameKey } from '@/lib/linkedin-match';
import type { createLinkedInMatcher, TrackedJob } from '@/lib/linkedin-match';
import { cleanLabel } from '@/lib/text';

// LinkedIn's authenticated and public layouts differ. Prefer posting IDs and links.
// Class names identify the card or header and its text when stable attributes aren't present.
// The 2026 search-results layout hashes its class names; its cards carry the ID in componentkey.
const IDS = ['data-job-id', 'data-occludable-job-id', 'data-entity-urn', 'componentkey'];
const NEW_CARD = '[role="button"][componentkey^="job-card-component-ref-"]';
const ID_ELEMENT = `[data-job-id], [data-occludable-job-id], [data-entity-urn^="urn:li:jobPosting:"], ${NEW_CARD}`;
const card = `${ID_ELEMENT}, [data-view-name="job-card"], .job-card-container, .job-search-card`;
const jobLink = 'a[href*="/jobs/view/"], a[href*="currentJobId="]';
const cardTitle = '.job-card-list__title, .job-card-container__link, .base-search-card__title, .artdeco-entity-lockup__title a';
const cardCompany = '.artdeco-entity-lockup__subtitle, .job-card-container__company-name, .job-card-container__primary-description, .base-search-card__subtitle';
const cardBody = '.artdeco-entity-lockup__content, .base-search-card__info';
const detailSel = '[data-view-name="job-details-top-card"], .job-details-jobs-unified-top-card__container--two-pane, .job-details-jobs-unified-top-card__container, .jobs-unified-top-card, .jobs-details-top-card, .top-card-layout';
const detailTitle = 'h1 a, h1, .job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title';
const detailCompany = '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .jobs-details-top-card__company-url';
const companyLink = 'a[href*="/company/"]';
const SELECTORS = {
  card, jobLink, cardTitle, cardCompany, cardBody, detail: detailSel, detailTitle, detailCompany, companyLink,
} as const;
export const LINKEDIN_JOB_ATTRIBUTES = [...IDS, 'href', 'aria-label', 'data-view-name'];

const MARK = 'data-jobfill-linkedin-status';
// The new layout's header block has no padding of its own, so the color bar needs room.
const PAD = 'data-jobfill-linkedin-pad';
const BADGE = 'data-jobfill-linkedin-badge';
const FULL_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const readId = (element: Element): string | undefined => {
  for (const attr of IDS) {
    const value = element.getAttribute(attr);
    const id = value?.match(/^(?:urn:li:jobPosting:|job-card-component-ref-)?(\d+)$/)?.[1];
    if (id) return id;
  }
  return undefined;
};

/**
 * LinkedIn repeats card text for screen readers and prefixes it with words like "Selected". The
 * aria-hidden copy is the text on screen, so prefer it over the whole element.
 */
const visibleText = (element: Element | null | undefined): string => {
  const hidden = element?.querySelector('[aria-hidden="true"]')?.textContent;
  return cleanLabel(hidden?.trim() ? hidden : element?.textContent ?? '');
};

function readPosting(root: Element, page: URL, detail = false) {
  const link = root.querySelector(jobLink);
  const href = link?.getAttribute('href');
  const postingUrl = href ? URL.parse(href, page) : null;
  // Cards with hashed classes have no title or company elements to go by: the title is the first
  // paragraph, the company the second.
  const [firstLine, secondLine] = detail ? [] : [...root.querySelectorAll('p')];
  const title = root.querySelector(detail ? detailTitle : cardTitle) ?? link ?? firstLine;
  const company = detail
    ? root.querySelector(detailCompany)
      ?? [...root.querySelectorAll(companyLink)].find((link) => link.textContent?.trim())
    : root.querySelector(cardCompany) ?? secondLine;
  const identifiedChild = root.querySelector(ID_ELEMENT);
  return {
    id: readId(root)
      ?? (postingUrl ? linkedInJobId(postingUrl.href) : undefined)
      ?? (identifiedChild ? readId(identifiedChild) : undefined),
    title: cleanLabel(title?.getAttribute('aria-label') ?? title?.querySelector('[aria-hidden="true"]')?.textContent ?? title?.textContent ?? ''),
    company: visibleText(company),
  };
}

/** In the new layout the header is the smallest block holding the posting link and the company link. */
function findNewDetail(doc: Document): Element | null {
  const link = [...doc.querySelectorAll('a[href*="/jobs/view/"]')].find((link) => !link.closest(`${card}, li`));
  for (let block = link?.parentElement; block && block !== doc.body; block = block.parentElement) {
    if (block.querySelector(`${card}, li`)) return null;
    if (block.querySelector(companyLink)) return block;
  }
  return null;
}

/** The text column of a card. The new layout's card is a row, so the badge goes next to the title's paragraphs. */
function cardSlot(card: Element): Element {
  const body = card.querySelector(cardBody);
  if (body || !card.matches(NEW_CARD)) return body ?? card;
  const [title, company] = card.querySelectorAll('p');
  let column = title?.parentElement;
  while (column && company && !column.contains(company)) column = column.parentElement;
  return column ?? card;
}

function findCards(doc: Document, detail: Element | null): Set<Element> {
  const cards = new Set<Element>();
  const exclude = `${detailSel}, a, button`;
  for (const node of doc.querySelectorAll(card)) {
    if (node.closest(exclude) || node.parentElement?.closest(card) || (detail && node.contains(detail))) continue;
    cards.add(node);
  }
  for (const link of doc.querySelectorAll(jobLink)) {
    if (link.parentElement?.closest(card) || link.closest(detailSel)) continue;
    const item = link.closest('li, article');
    if (item && !(detail && item.contains(detail))) cards.add(item);
  }
  return cards;
}

export interface ListedJob {
  id?: string;
  title: string;
  company: string;
}

/** The job cards on a results page with what they say, in page order. Reads the page and never writes to it. */
export function readJobCards(doc: Document, page: URL): [Element, ListedJob][] {
  const cards = [...findCards(doc, doc.querySelector(detailSel) ?? findNewDetail(doc))];
  return cards
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    .map((element) => [element, readPosting(element, page)]);
}

/** The posting LinkedIn shows beside the results, or on its own page. */
export function readOpenPosting(doc: Document, page: URL): ListedJob | undefined {
  const detail = doc.querySelector(detailSel) ?? findNewDetail(doc);
  return detail ? readPosting(detail, page, true) : undefined;
}

/** The posting whose card holds `target`, for a click that picks it. A card's own buttons, such as Dismiss, don't. */
export function pickedJobId(doc: Document, page: URL, target: Element): string | undefined {
  if (target.closest('button')) return undefined;
  const picked = [...findCards(doc, doc.querySelector(detailSel) ?? findNewDetail(doc))].find((element) => element.contains(target));
  return picked && readPosting(picked, page).id;
}

/** The part of a card that opens its posting, or undefined while LinkedIn has the card emptied. */
export function cardOpener(element: Element): HTMLElement | undefined {
  const opener = element.matches(NEW_CARD) && element.childElementCount ? element : element.querySelector(NEW_CARD) ?? element.querySelector(jobLink);
  return opener instanceof HTMLElement ? opener : undefined;
}

type BadgePart = string | Date;

// Labels for exact posting | name match | another role at the same company.
const BADGE_LABELS = {
  applied: 'Applied|Possibly applied|Applied to another role',
  offer: 'Offer|Possible offer|Offer for another role',
  rejected: 'Rejected|Possibly rejected|Other role rejected',
} as const;

const lastAt = (job: TrackedJob, status: TrackedJob['status']) =>
  job.history.findLast((event) => event.status === status && !event.undated)?.at;

const dateOf = (at: number | undefined): Date | undefined => {
  const date = new Date(at!);
  return isNaN(+date) ? undefined : date;
};

const localDayNumber = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

// [relative label, full date for the hover title, local YYYY-MM-DD for datetime].
export const dateView = (date: Date, now: Date): [string, string, string] => {
  const full = FULL_DATE.format(date);
  const days = localDayNumber(now) - localDayNumber(date);
  const pad = (value: number) => `${value}`.padStart(2, '0');
  return [
    days < 0 ? full : days ? `${days} day${days > 1 ? 's' : ''} ago` : 'today',
    full,
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
  ];
};

// [status attribute value, parts], where a Date part renders as a <time>.
export const badgeFor = (match: NonNullable<ReturnType<ReturnType<typeof createLinkedInMatcher>>>): [string, BadgePart[]] => {
  const { job, confidence } = match;
  const bucket = job.status === 'offer' || job.status === 'rejected' ? job.status : 'applied';
  const index = confidence === 'id' ? 0 : confidence === 'name' ? 1 : 2;
  const label = BADGE_LABELS[bucket].split('|')[index]!;
  const status = ['', 'possible-', 'company-'][index] + bucket;
  const appliedAt = dateOf(job.appliedAt ?? lastAt(job, 'applied'));
  const parts: BadgePart[] = [label];

  if (bucket === 'applied') {
    if (appliedAt) parts.push(' ', appliedAt);
    return [status, parts];
  }
  const outcomeAt = dateOf(lastAt(job, bucket));
  if (outcomeAt) {
    parts.push(' ', outcomeAt);
    if (appliedAt) parts.push(' · Applied ', appliedAt);
  } else if (appliedAt) {
    parts.push(' · Applied ', appliedAt);
  }
  return [status, parts];
};

/** A link to the job in izipply. LinkedIn's card is a button, so the click must not reach it. */
const openLink = (doc: Document, href: string) => {
  const link = doc.createElement('a');
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Open in izipply';
  for (const type of ['click', 'keydown']) link.addEventListener(type, (event) => event.stopPropagation());
  return link;
};

export interface LinkedInHighlightReport {
  /** Job cards the selectors recognised. */
  cards: number;
  /** Whether a job detail panel was found. */
  detail: boolean;
  /** Cards whose title or company could not be read. */
  unreadable: number;
}

/** Selectors that matched nothing, for the one-time layout-mismatch warning. */
export function zeroMatchSelectors(doc: Document): string[] {
  return (Object.keys(SELECTORS) as (keyof typeof SELECTORS)[]).filter((key) => !doc.querySelector(SELECTORS[key]));
}

/** Signs of jobs the selectors could not turn into cards or a detail panel. */
export function linkedInJobEvidence(doc: Document): { jobLinks: number; jobIds: number } {
  return {
    jobLinks: doc.querySelectorAll('a[href*="/jobs/view/"]').length,
    jobIds: doc.querySelectorAll(`${ID_ELEMENT}, [componentkey^="job-card-component-ref-"]`).length,
  };
}

export function createLinkedInHighlights(doc: Document) {
  const marks = new Map<Element, HTMLSpanElement>();
  const shown = new WeakMap<HTMLSpanElement, string>();

  const remove = (target: Element, label: HTMLSpanElement) => {
    label.remove();
    target.removeAttribute(MARK);
    target.removeAttribute(PAD);
    marks.delete(target);
  };

  return {
    /** `jobLink` returns the job's page in izipply, when there is one to open. */
    render(page: URL, match: ReturnType<typeof createLinkedInMatcher>, jobLink?: (job: TrackedJob) => string | undefined): LinkedInHighlightReport {
      const marked = new Set<Element>();
      const classicDetail = doc.querySelector(detailSel);
      const detail = classicDetail ?? findNewDetail(doc);
      const selectedId = linkedInJobId(page.href);
      let selectedCardName: string | undefined;
      let cards = 0;
      let unreadable = 0;

      const apply = (target: Element, slot: Element, posting: ReturnType<typeof readPosting>) => {
        const found = match(posting);
        if (!found) return;
        const badge = badgeFor(found);
        const href = jobLink?.(found.job);
        let label = marks.get(target);
        if (!label) {
          label = doc.createElement('span');
          label.setAttribute(BADGE, '');
          marks.set(target, label);
        }
        if (target.getAttribute(MARK) !== badge[0]) target.setAttribute(MARK, badge[0]);
        const now = new Date();
        // Build the cache key first so no-op MutationObserver ticks allocate zero DOM nodes.
        let content = href ?? '';
        const formattedDates: [string, string, string][] = [];
        for (const part of badge[1]) {
          if (typeof part === 'string') {
            content += `\0${part}`;
          } else {
            const formatted = dateView(part, now);
            formattedDates.push(formatted);
            content += `\0${formatted[0]}\0${formatted[1]}`;
          }
        }
        if (shown.get(label) !== content) {
          const nodes: (Node | string)[] = [];
          let dateIndex = 0;
          for (const part of badge[1]) {
            if (typeof part === 'string') {
              nodes.push(part);
            } else {
              const [text, title, dateTime] = formattedDates[dateIndex++]!;
              nodes.push(Object.assign(doc.createElement('time'), { dateTime, title, textContent: text }));
            }
          }
          if (href) nodes.push(' · ', openLink(doc, href));
          label.replaceChildren(...nodes);
          shown.set(label, content);
        }
        if (label.parentElement !== slot) slot.append(label);
        marked.add(target);
      };

      for (const card of findCards(doc, detail)) {
        cards++;
        const posting = readPosting(card, page);
        if (!posting.title || !posting.company) unreadable++;
        if (selectedId && posting.id === selectedId) selectedCardName = postingNameKey(posting);
        apply(card, cardSlot(card), posting);
      }

      if (detail) {
        const posting = readPosting(detail, page, true);
        if (!posting.id || !selectedId || posting.id === selectedId) {
          // A split view can still show the previous job after the URL changes.
          const routeIdentifiesHeader = page.pathname.startsWith('/jobs/view/')
            || (selectedCardName && selectedCardName === postingNameKey(posting));
          apply(detail, detail, { ...posting, id: posting.id ?? (routeIdentifiesHeader ? selectedId : undefined) });
          if (!classicDetail && marked.has(detail) && !detail.hasAttribute(PAD)) detail.setAttribute(PAD, '');
        }
      }

      for (const [target, label] of marks) {
        if (!marked.has(target)) remove(target, label);
      }
      return { cards, detail: !!detail, unreadable };
    },
    clear() {
      for (const [target, label] of marks) remove(target, label);
    },
  };
}
