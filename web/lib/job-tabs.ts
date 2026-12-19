/** The job page's panels, grouped into link tabs. Kept in one place so a deep link, anchor and tab stay in step. */
export const JOB_TABS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'details', label: 'Details' },
  { id: 'posting', label: 'Posting & fit' },
  { id: 'prep', label: 'Interview prep' },
] as const;

export type JobTabId = (typeof JOB_TABS)[number]['id'];

/** Existing section anchors on the job page, so a saved link still opens the tab that holds its section. */
export const JOB_SECTION_TAB: Record<string, JobTabId> = {
  timeline: 'timeline',
  'history-h': 'timeline',
  schedule: 'timeline',
  'schedule-h': 'timeline',
  details: 'details',
  'details-h': 'details',
  company: 'details',
  posting: 'posting',
  requirements: 'posting',
  fit: 'posting',
  prep: 'prep',
  'prep-h': 'prep',
  'prep-posting-h': 'prep',
  'prep-interviews-h': 'prep',
  'prep-notes-h': 'prep',
  'prep-message-h': 'prep',
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseJobTab(raw: unknown): JobTabId | undefined {
  return JOB_TABS.find((tab) => tab.id === raw)?.id;
}

export function jobTabForSection(id: string): JobTabId | undefined {
  return Object.hasOwn(JOB_SECTION_TAB, id) ? JOB_SECTION_TAB[id] : undefined;
}

/** A tab's address, keeping the job's other query parameters such as a saved timeline search. */
export function jobTabHref(jobId: string, id: JobTabId, query = ''): string {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  params.delete('tab');
  const rest = params.toString();
  return `/jobs/${encodeURIComponent(jobId)}?tab=${id}${rest ? `&${rest}` : ''}`;
}

export function initialJobTab(params: { tab?: string | string[] }): JobTabId {
  return parseJobTab(first(params.tab)) ?? 'timeline';
}
