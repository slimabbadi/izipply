import { readStorage, writeStorage } from '@shared/safe-storage';

export const JOB_LAYOUTS = ['board', 'list'] as const;
export type JobLayout = (typeof JOB_LAYOUTS)[number];
export const JOB_LAYOUT_LABEL: Record<JobLayout, string> = { board: 'Board', list: 'List' };

/** Kept per browser in local storage, never synced, exported or sent to a server. */
export const JOB_LAYOUT_KEY = 'jobfill:view';

/** A stored value is only trusted when it names a layout; anything else reads as the board. */
export function parseJobLayout(raw: unknown): JobLayout {
  return JOB_LAYOUTS.find((layout) => layout === raw) ?? 'board';
}

export const readJobLayout = (): JobLayout => parseJobLayout(readStorage('local', JOB_LAYOUT_KEY));

/** Says whether the choice stuck, so a blocked storage can be told apart from a saved one. */
export const writeJobLayout = (layout: JobLayout): boolean => writeStorage('local', JOB_LAYOUT_KEY, layout);
