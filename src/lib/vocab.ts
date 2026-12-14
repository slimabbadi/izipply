/**
 * The words both halves of izipply use for the same thing, defined once. The web app and the extension
 * import them, so one name is never typed twice. tests/vocab.test.ts keeps the old names out of both.
 */
export { STAGES, stageLabel } from './stages';
export { STATUS_LABEL } from './types';

/** Navigation and page names. The extension has Profile, Saved answers and Tools; the web app has the rest. */
export const NAV = {
  today: 'Today',
  jobs: 'Jobs',
  addJob: 'Add job',
  analytics: 'Analytics',
  settings: 'Settings',
  profile: 'Profile',
  answers: 'Saved answers',
  tools: 'Tools',
} as const;

/** How well the resume matches a posting's keywords. */
export const RESUME_FIT = 'Resume fit';

/** What a link to the same job or board on the server says. */
export const OPEN_IN_IZIPPLY = 'Open in izipply';
export const OPEN_BOARD_IN_IZIPPLY = 'Open board in izipply';
