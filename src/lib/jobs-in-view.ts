import { badgeFor } from '@/content/linkedin-highlights';
import type { ListedJob } from '@/content/linkedin-highlights';
import { createLinkedInMatcher, isMarked, LINKEDIN_HOST } from './linkedin-match';
import { daysAgo } from './dates';
import { statusLine } from './next-step';
import type { JobsCount } from './next-step';
import { cleanTitle } from './text';
import type { Application, JobInfo, Status } from './types';

export interface JobRow extends ListedJob {
  /** The job on the board this posting matches, or another role at the same company. */
  tracked?: Application;
  /** The posting's own status, or `company` for another role there. Undefined when it is new to the owner. */
  tone?: Status | 'company';
  /** Matched by name rather than by posting, so it may be a different opening. */
  possible?: boolean;
  /** What the owner did with it, and how long ago. */
  line?: string;
  /** That line, and when the owner applied where the line says something later. */
  label?: string;
}

/** LinkedIn's posting page, built from the numeric id only: nothing else read from the page becomes a link. */
export const postingUrl = (job: ListedJob): string | undefined =>
  job.id && /^\d+$/.test(job.id) ? `https://www.${LINKEDIN_HOST}/jobs/view/${job.id}/` : undefined;

/** What the side panel knows about the page beside it. */
export interface PageJobs extends JobsCount {
  /** The page shows results, so the list leads even while it is empty. */
  results: boolean;
  /** The background the page draws its results on. Known once the list has been lined up. */
  ground?: 'light' | 'dark';
  /** The job the owner picked, when it is on the list. */
  picked?: PickedJob;
}

/** A listed job the owner picked. Its description and form are only on the posting itself. */
export interface PickedJob {
  job: JobInfo;
  /** What the list says about it, unless it is new to the owner. */
  label?: string;
  /** The job on the board that says so, when it may be a different opening. */
  other?: string;
}

export function pickedJob(row: JobRow): PickedJob | undefined {
  const url = postingUrl(row);
  if (!url) return undefined;
  return {
    job: { title: cleanTitle(row.title), company: row.company, location: '', url, urlKey: `${LINKEDIN_HOST}/jobs/view/${row.id}`, source: 'LinkedIn' },
    label: row.label,
    other: row.possible || row.tone === 'company' ? row.tracked?.id : undefined,
  };
}

/** What the owner already knows about each posting on a results page, in page order. */
export function jobRows(jobs: readonly ListedJob[], applications: readonly Application[], now = new Date()): JobRow[] {
  const byId = new Map(applications.map((app) => [app.id, app]));
  const sent = createLinkedInMatcher(applications);
  const any = createLinkedInMatcher(applications, () => true);
  return jobs.map((job) => {
    // A posting that was saved here and applied to under another row reads as applied, as it does on the page.
    const marked = sent(job);
    const found = marked && marked.confidence !== 'company' ? marked : any(job);
    if (!found) return job;
    const tracked = byId.get(found.job.id)!;
    if (found.confidence === 'company') {
      const [line = '', ...applied] = badgeFor(found)[1].map((part) => typeof part === 'string' ? part : daysAgo(+part, +now)).join('').split(' · ');
      return { ...job, tracked, tone: 'company', line, label: [line, ...applied].join(' · ') };
    }
    const possible = found.confidence === 'name';
    const known = statusLine(tracked, +now);
    const line = !possible ? known : tracked.status === 'offer' ? `Possible ${known.toLowerCase()}` : `Possibly ${known.toLowerCase()}`;
    const { status, appliedAt } = tracked;
    const label = isMarked(tracked) && status !== 'applied' && appliedAt != null ? `${line} · Applied ${daysAgo(appliedAt, +now)}` : line;
    return { ...job, tracked, tone: status, possible, line, label };
  });
}
