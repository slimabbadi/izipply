import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const state = vi.hoisted(() => ({
  enabled: false,
  savePostingText: true,
  listener: null as null | ((msg: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown),
  fillPage: vi.fn(async () => ({ filled: 1, needsYou: 0 })),
  recordJob: vi.fn(),
  learnAnswers: vi.fn(),
  updateApplication: vi.fn(),
  setVisible: vi.fn(),
  refresh: null as null | (() => void),
  apps: [] as { id: string; company: string; title: string; status: string; appliedAt?: number }[],
  jobs: [] as Record<string, unknown>[],
}));
vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (config: unknown) => config }));
vi.mock('wxt/browser', () => ({
  browser: { runtime: { onMessage: { addListener: (fn: typeof state.listener) => { state.listener = fn; } } } },
}));
vi.mock('../src/lib/store', () => ({
  getSettings: async () => ({ ...DEFAULT_SETTINGS, enabled: state.enabled, savePostingText: state.savePostingText }),
  getAll: async () => ({
    profile: { firstName: 'Slim' }, answers: [],
    settings: { ...DEFAULT_SETTINGS, enabled: state.enabled, savePostingText: state.savePostingText },
  }),
  getApplications: async () => state.apps,
  getAccent: async () => 'teal',
  findApplication: (apps: typeof state.apps, job: Record<string, unknown>) => {
    state.jobs.push(job);
    return apps.find((app) => app.company === job.company && app.title === job.title);
  },
  recordJob: state.recordJob,
  learnAnswers: state.learnAnswers,
  updateApplication: state.updateApplication,
  onChange: (fn: () => void) => { state.refresh = fn; return () => {}; },
}));
vi.mock('../src/lib/fill', () => ({
  looksLikeApplication: () => true,
  fillPageWithUndo: async () => ({ report: await state.fillPage(), undo: { writes: [], notUndone: [] } }),
  captureAnswers: () => [],
  restoreUndo: () => ({ restored: 0, skipped: [], notUndone: [] }),
  describePage: () => [],
}));
vi.mock('../src/content/panel-loader', () => ({
  createPanelLoader: () => ({ setVisible: state.setVisible, refresh: vi.fn(), destroy: vi.fn(), isOpen: false, open: vi.fn(async () => {}) }),
}));
// The wait for the owner's agreement has its own tests in consent.test.ts.
vi.mock('../src/lib/consent', () => ({ whenAgreed: (start: () => void) => start() }));
import content from '../src/entrypoints/content';

beforeEach(() => {
  vi.clearAllMocks();
  state.enabled = false;
  state.savePostingText = true;
  state.apps = [];
  state.jobs = [];
  document.body.replaceChildren();
});

function send(type: string) {
  return new Promise((resolve) => {
    expect(state.listener?.({ type }, {}, resolve)).toBe(true);
  });
}

it('blocks filling and tracking while off, then resumes without a reload', async () => {
  const cleanup: (() => void)[] = [];
  content.main({ onInvalidated: (fn: () => void) => cleanup.push(fn) } as never);
  await vi.waitFor(() => expect(state.setVisible).toHaveBeenLastCalledWith(false));
  await send('fill');
  await send('mark-applied');
  await send('save-job');
  expect(state.fillPage).not.toHaveBeenCalled();
  expect(state.recordJob).not.toHaveBeenCalled();
  expect(state.learnAnswers).not.toHaveBeenCalled();

  state.enabled = true;
  state.refresh?.();
  await vi.waitFor(() => expect(state.setVisible).toHaveBeenLastCalledWith(true));
  await send('fill');
  expect(state.fillPage).toHaveBeenCalledOnce();
  expect(state.recordJob).toHaveBeenCalledOnce();
  cleanup.forEach((fn) => fn());
});

it('saves the page’s posting text only while Save the posting text is on', async () => {
  document.body.innerHTML = `<script type="application/ld+json">${JSON.stringify({
    '@type': 'JobPosting', title: 'Developer', hiringOrganization: { name: 'Acme' },
    description: '<p>Build reliable APIs.</p><ul><li>Own the queue</li></ul>',
  })}</script><h1>Developer</h1>`;
  state.enabled = true;
  state.savePostingText = false;
  const cleanup: (() => void)[] = [];
  content.main({ onInvalidated: (fn: () => void) => cleanup.push(fn) } as never);
  await vi.waitFor(() => expect(state.setVisible).toHaveBeenLastCalledWith(true));

  await send('save-job');
  const withoutText = state.recordJob.mock.calls.at(-1)?.[0] as Record<string, unknown>;
  expect(withoutText.title).toBe('Developer');
  expect(withoutText).not.toHaveProperty('postingText');

  state.recordJob.mockResolvedValue({ title: 'Developer', company: 'Acme' });
  state.recordJob.mockClear();
  state.savePostingText = true;
  await send('mark-applied');
  const withText = state.recordJob.mock.calls.at(-1)?.[0] as Record<string, unknown>;
  expect(withText.postingText).toContain('Build reliable APIs.');
  cleanup.forEach((fn) => fn());
});

it('does not extract posting text for the earlier-application banner or confirmation check', async () => {
  document.body.innerHTML = `<script type="application/ld+json">${JSON.stringify({
    '@type': 'JobPosting', title: 'Developer', hiringOrganization: { name: 'Acme' },
    description: `<p>${'Long posting text. '.repeat(100)}</p>`,
  })}</script><h1>Developer</h1><p>Thank you for applying.</p>`;
  state.enabled = true;
  state.savePostingText = true;
  state.apps = [{ id: 'app-1', status: 'filled', company: 'Acme', title: 'Developer' }];
  const cleanup: (() => void)[] = [];
  content.main({ onInvalidated: (fn: () => void) => cleanup.push(fn) } as never);
  // Both the banner check and the confirmation check run on load; the confirmation updates the job.
  await vi.waitFor(() => expect(state.updateApplication).toHaveBeenCalledWith('app-1', { status: 'applied' }));
  await vi.waitFor(() => expect(state.jobs.length).toBeGreaterThanOrEqual(2));
  expect(state.jobs.every((job) => !('postingText' in job))).toBe(true);

  // The same page still has posting text available when the owner explicitly saves the job.
  state.recordJob.mockResolvedValue({ title: 'Developer', company: 'Acme' });
  await send('save-job');
  expect(state.recordJob.mock.calls.at(-1)?.[0]).toMatchObject({ company: 'Acme', title: 'Developer' });
  expect((state.recordJob.mock.calls.at(-1)?.[0] as Record<string, unknown>).postingText).toContain('Long posting text.');
  cleanup.forEach((fn) => fn());
});
