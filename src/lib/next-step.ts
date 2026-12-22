import { daysAgo } from './dates';
import { isLinkedInJobsPage, LINKEDIN_HOST } from './linkedin-match';
import { STATUS_LABEL } from './types';
import type { FormInfo, PageInfo, Status, StatusEvent } from './types';

/** LinkedIn jobs pages that show results rather than one posting. */
const LINKEDIN_SEARCH_PATH = /^\/jobs(?:\/?$|\/(?:search|search-results|collections)(?:\/|$))/;

export const HIGHLIGHTER_MISMATCH = 'Highlighter can’t find jobs on this page. LinkedIn may have changed its layout.';

export type NextStepSurface = 'popup' | 'sidepanel';

export type NextStepState =
  | 'paused'
  | 'unreachable'
  | 'loading'
  | 'tracked'
  | 'form'
  | 'easy-apply'
  | 'saved'
  | 'posting'
  | 'results'
  | 'waiting-mail'
  | 'no-job';

export type NextStepActionId =
  | 'turn'
  | 'board'
  | 'job'
  | 'fill'
  | 'details'
  | 'apply'
  | 'save'
  | 'replies'
  | 'fix'
  | 'status'
  | 'review';

export interface NextStepAction {
  id: NextStepActionId;
  label: string;
  /** A quiet primary uses the default button face instead of the accent fill. */
  quiet?: boolean;
}

export interface NextStepResult {
  state: NextStepState;
  headline: string;
  detail: string;
  primary?: NextStepAction;
  alternatives: NextStepAction[];
  /** What the owner did with the job, shown above its title. `new` when it isn't on the board. */
  status?: { status: Status | 'new'; line: string };
  /** The job the step is about, under the headline. `role` only where the headline isn't the role itself. */
  job?: { role?: string; company: string; location: string };
}

/** How many jobs the side panel lists from a results page, and how many the owner has no history with. */
export interface JobsCount {
  total: number;
  fresh: number;
}

export interface NextStepPage {
  posting: boolean;
  searchList: boolean;
  hasForm: boolean;
  fields?: number;
  ready?: number;
  answered?: number;
  needed?: number;
  role?: string;
  company?: string;
  location?: string;
  easyApply?: boolean;
  highlighterMismatch?: boolean;
  highlighterCount?: number;
  /** Set by the side panel, which lists the jobs itself. */
  jobs?: JobsCount;
}

export interface NextStepTracked {
  id: string;
  status: Status;
  appliedAt?: number;
  createdAt?: number;
  history?: readonly StatusEvent[];
  role?: string;
  company?: string;
  location?: string;
}

export interface NextStepInput {
  surface: NextStepSurface;
  enabled: boolean;
  /** False when no content script answered for the active tab. */
  reachable: boolean;
  loading: boolean;
  page: NextStepPage | null;
  tracked?: NextStepTracked | null;
  hasResume: boolean;
  waitingCount: number;
  sentToday: number;
  now?: number;
}

export interface PageContext {
  posting: boolean;
  searchList: boolean;
  /** Any LinkedIn jobs page. Picking a result makes the page read as that posting, with the results still beside it. */
  linkedInJobs: boolean;
  hasForm: boolean;
  fields?: number;
  ready?: number;
  answered?: number;
  needed?: number;
  easyApply: boolean;
}

/**
 * What izipply sees on the page. LinkedIn's own jobs-page detector separates postings from search lists; on other
 * sites the job extraction's ATS detection or posting details (requirements, tasks or company metadata) mark a
 * posting. An application form is its own page context. Unknown pages are none.
 */
export function pageContext(page: PageInfo, form: FormInfo | null): PageContext {
  const url = URL.parse(page.job.url) ?? undefined;
  const linkedIn = !!url && isLinkedInJobsPage(url);
  const linkedInHost = !!url && (url.hostname === LINKEDIN_HOST || url.hostname.endsWith(`.${LINKEDIN_HOST}`));
  const searchList = !!url && linkedIn && LINKEDIN_SEARCH_PATH.test(url.pathname);
  const host = url?.hostname.replace(/^www\./, '') ?? '';
  const meta = page.job.companyMeta ?? {};
  const ats = page.job.source !== '' && page.job.source !== host;
  const details = !!(page.job.requirements?.length || page.job.tasks?.length
    || meta.employmentType || meta.salary || meta.workMode);
  const posting = linkedInHost ? linkedIn && !searchList : ats || details;
  const hasForm = page.hasForm || form !== null;
  return {
    posting,
    searchList,
    linkedInJobs: linkedIn,
    hasForm,
    fields: hasForm ? form?.fields : undefined,
    ready: hasForm ? form?.ready : undefined,
    answered: hasForm ? form?.answered : undefined,
    needed: hasForm ? form?.needed : undefined,
    easyApply: page.easyApply === true,
  };
}

const clean = (value?: string) => (value ?? '').trim();

function countOf(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * A job's status and how long it has had it: "Applied 6 days ago", "Interviewing for 4 days". Only the status when
 * its date isn't known.
 */
export function statusLine(job: Pick<NextStepTracked, 'status' | 'appliedAt' | 'createdAt' | 'history'>, now = Date.now()): string {
  const { status } = job;
  const since = job.history?.findLast((event) => event.status === status && !event.undated)?.at;
  const at = status === 'applied' ? job.appliedAt ?? since : since ?? (status === 'saved' ? job.createdAt : undefined);
  if (at == null || isNaN(at)) return STATUS_LABEL[status];
  const when = daysAgo(at, now);
  if (status === 'interviewing') return when.endsWith(' ago') ? `Interviewing for ${when.slice(0, -4)}` : `Interviewing since ${when}`;
  return status === 'filled' ? `Filled ${when}, not sent` : `${STATUS_LABEL[status]} ${when}`;
}

const NEW = { status: 'new', line: 'New' } as const;

/** What a job without a readable title is called. */
const TRACKED_HEADLINE: Partial<Record<Status, string>> = {
  interviewing: 'You’re interviewing here',
  offer: 'You have an offer here',
  rejected: 'This application was rejected',
  withdrawn: 'You withdrew this application',
};

function trackedHeadline(status: Status): string {
  return TRACKED_HEADLINE[status] ?? 'You’ve applied here';
}

/**
 * The one next step for the current page: one headline, one short description, one main action and at most two
 * quiet alternatives. Pure and ordered so the first matching state wins; the popup and the side panel render
 * the same decision.
 */
export function nextStep(input: NextStepInput): NextStepResult {
  const { surface, page, tracked } = input;
  const now = input.now ?? Date.now();
  // The board's own words for a job win over the page's.
  const role = clean(tracked?.role) || clean(page?.role);
  const job = {
    company: clean(tracked?.company) || clean(page?.company),
    location: clean(tracked?.location) || clean(page?.location),
  };

  if (!input.enabled) {
    return {
      state: 'paused',
      headline: 'izipply is paused',
      detail: 'Filling and tracking are off on every site.',
      primary: { id: 'turn', label: 'Turn on' },
      alternatives: [],
    };
  }

  if (!input.reachable) {
    return {
      state: 'unreachable',
      headline: 'Can’t read this page',
      detail: 'Browser pages and the Web Store are off-limits. Pages opened before installing need a reload.',
      primary: { id: 'board', label: 'Open the board', quiet: true },
      alternatives: [],
    };
  }

  if (input.loading) {
    return {
      state: 'loading',
      headline: 'Looking at this page…',
      detail: '',
      alternatives: [],
    };
  }

  if (tracked && tracked.status !== 'saved' && tracked.status !== 'filled') {
    return {
      state: 'tracked',
      headline: role || trackedHeadline(tracked.status),
      detail: '',
      primary: { id: 'job', label: 'Open the job' },
      alternatives: [
        { id: 'fix', label: 'Fix details' },
        { id: 'status', label: 'Change status' },
      ],
      status: { status: tracked.status, line: statusLine(tracked, now) },
      job,
    };
  }

  if (page && page.hasForm) {
    const total = page.fields;
    const ready = page.ready;
    const resume = input.hasResume ? 'Your resume is saved.' : 'No resume saved yet.';
    const formJob = { role, ...job };
    const needsDetails = total != null && ready === 0;
    const alternatives: NextStepAction[] = [];
    if (surface === 'popup') alternatives.push({ id: 'review', label: 'Review fields' });
    // Nothing left to fill because the fields have their values, not because the profile is empty.
    if (total != null && ready === 0 && page.answered) {
      const needed = page.needed ?? 0;
      return {
        state: 'form',
        headline: needed ? `${countOf(needed, 'required field needs', 'required fields need')} you` : 'Check it, then send it',
        detail: `${page.answered} of ${countOf(total, 'field has', 'fields have')} an answer.`,
        primary: { id: 'apply', label: 'Mark as applied', quiet: true },
        alternatives,
        job: formJob,
      };
    }
    alternatives.push({ id: 'apply', label: 'Mark as applied' });
    return {
      state: 'form',
      headline: needsDetails ? 'This form needs your details'
        : total != null && ready != null ? `${ready} of ${countOf(total, 'field', 'fields')} covered` : 'Ready to fill this form',
      detail: resume,
      primary: needsDetails
        ? { id: 'details', label: 'Add your details' }
        : {
          id: 'fill',
          label: total != null && ready != null
            ? `Fill ${countOf(ready, 'field', 'fields')}`
            : 'Fill this form',
        },
      alternatives,
      job: formJob,
    };
  }

  if (page?.easyApply) {
    return {
      state: 'easy-apply',
      headline: role || 'Apply on LinkedIn, we’ll log it',
      detail: `${role ? 'Apply on LinkedIn, we’ll log it. ' : ''}It goes on your board when LinkedIn confirms it was sent.`,
      primary: { id: 'apply', label: 'Mark as applied', quiet: true },
      alternatives: [{ id: 'save', label: 'Save for later' }],
      status: tracked ? { status: tracked.status, line: statusLine(tracked, now) } : NEW,
      job,
    };
  }

  if (tracked) {
    return {
      state: 'saved',
      headline: role || 'Saved, not sent yet',
      detail: '',
      primary: { id: 'apply', label: 'Mark as applied' },
      alternatives: [
        { id: 'fix', label: 'Fix details' },
        { id: 'job', label: 'Open the job' },
      ],
      status: { status: tracked.status, line: statusLine(tracked, now) },
      job,
    };
  }

  if (page?.posting) {
    return {
      state: 'posting',
      headline: role || 'Not on your board yet',
      detail: '',
      primary: { id: 'save', label: 'Save this job' },
      alternatives: [{ id: 'apply', label: 'Mark as applied' }],
      status: NEW,
      job,
    };
  }

  if (page?.searchList && page.jobs?.total) {
    const { total, fresh } = page.jobs;
    return {
      state: 'results',
      // The list under it is the next step, so nothing stands between them.
      headline: fresh ? countOf(fresh, 'new job', 'new jobs') : `Nothing new in ${countOf(total, 'job', 'jobs')}`,
      detail: '',
      alternatives: [],
    };
  }

  if (page?.searchList) {
    const count = Math.max(0, page.highlighterCount ?? 0);
    return {
      state: 'results',
      headline: page.highlighterMismatch ? HIGHLIGHTER_MISMATCH
        : count ? `${countOf(count, 'job', 'jobs')} highlighted here` : 'Pick a job to start',
      detail: 'Open a posting to save or track it.',
      primary: { id: 'board', label: 'Open the board' },
      alternatives: [],
    };
  }

  const sent = `You’ve sent ${countOf(input.sentToday, 'application', 'applications')} today.`;

  if (input.waitingCount > 0) {
    return {
      state: 'waiting-mail',
      headline: `${countOf(input.waitingCount, 'reply', 'replies')} to check`,
      detail: `No job on this page. ${sent}`,
      primary: { id: 'replies', label: 'Review replies' },
      alternatives: [{ id: 'board', label: 'Open the board' }],
    };
  }

  return {
    state: 'no-job',
    headline: 'No job on this page',
    detail: `Open a job posting or an application form. ${sent}`,
    primary: { id: 'board', label: 'Open the board' },
    alternatives: [],
  };
}
