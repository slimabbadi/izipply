import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  listener: null as null | ((msg: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown),
  cleanups: [] as (() => void)[],
  fillPageWithUndo: vi.fn(async () => ({
    report: { filled: 1, needsYou: 0, fields: [] },
    undo: { writes: [], notUndone: ['Field'] },
  })),
  restoreUndo: vi.fn(() => ({ restored: 1, skipped: [], notUndone: [] })),
  recordJob: vi.fn(async () => ({ title: 'Developer', company: 'Acme' })),
  learnAnswers: vi.fn(async () => 0),
  hasForm: true,
  rows: [] as { status: string }[],
  accent: 'orchid',
  variants: [] as { id: string; name: string; fileName: string; type: string; size: number; createdAt: number; updatedAt: number }[],
  getVariantFile: vi.fn(async () => null as null | { name: string; type: string; size: number; dataUrl: string }),
  panelFill: null as null | ((variantId?: string | null) => Promise<unknown>),
}));

vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (config: unknown) => config }));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onMessage: { addListener: (fn: typeof state.listener) => { state.listener = fn; } },
      sendMessage: vi.fn(async () => undefined),
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
  },
}));
vi.mock('../src/lib/store', () => ({
  getAll: async () => ({
    profile: { firstName: 'Ada' }, answers: [], resume: null, coverLetter: null, applications: [],
    settings: { enabled: true, dailyGoal: 5, showFloatingButton: true, overwriteFilled: false, learnAnswers: false },
    variants: state.variants, variantLinks: {},
  }),
  getVariantFile: state.getVariantFile,
  getSettings: async () => ({ enabled: true, showFloatingButton: true, learnAnswers: false }),
  getApplications: async () => [],
  getAccent: async () => state.accent,
  findApplication: () => undefined,
  recordJob: state.recordJob,
  learnAnswers: state.learnAnswers,
  updateApplication: vi.fn(async () => undefined),
  onChange: () => () => {},
}));
vi.mock('../src/lib/fill', () => ({
  looksLikeApplication: () => state.hasForm,
  fillPageWithUndo: state.fillPageWithUndo,
  captureAnswers: () => [],
  restoreUndo: state.restoreUndo,
  describePage: () => state.rows,
}));
vi.mock('../src/content/panel-loader', () => ({
  createPanelLoader: (deps: { fill: (variantId?: string | null) => Promise<unknown> }) => {
    state.panelFill = deps.fill;
    return { setVisible: vi.fn(), refresh: vi.fn(), destroy: vi.fn(), isOpen: false, open: vi.fn(async () => {}) };
  },
}));

// The wait for the owner's agreement has its own tests in consent.test.ts.
vi.mock('../src/lib/consent', () => ({ whenAgreed: (start: () => void) => start() }));
import content from '../src/entrypoints/content';

let shadow: ShadowRoot | null = null;
let navigation: EventTarget;

beforeEach(() => {
  vi.clearAllMocks();
  state.cleanups = [];
  state.hasForm = true;
  state.rows = [];
  state.accent = 'orchid';
  state.variants = [];
  state.getVariantFile.mockResolvedValue(null);
  state.panelFill = null;
  document.body.replaceChildren();
  history.replaceState({}, '', '/start');
  navigation = new EventTarget();
  Object.defineProperty(window, 'navigation', { configurable: true, value: navigation });
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
    const root = attach.call(this, init);
    shadow = root;
    return root;
  });
});

afterEach(() => {
  for (const cleanup of state.cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(window, 'navigation');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  shadow = null;
});

function start() {
  content.main({ onInvalidated: (fn: () => void) => state.cleanups.push(fn) } as never);
  if (!shadow) throw new Error('the filler did not create its UI');
  return shadow;
}

function undoButton(root: ShadowRoot): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('.undo');
  if (!button) throw new Error('no undo button');
  return button;
}

function send(type: 'fill' | 'mark-applied' | 'page-info') {
  return new Promise((resolve) => {
    expect(state.listener?.({ type }, {}, resolve)).toBe(true);
  });
}

async function fillOnce() {
  await send('fill');
  expect(state.fillPageWithUndo).toHaveBeenCalledOnce();
}

it('claims no variant for a direct fill with the single saved résumé, and keeps that on submit', async () => {
  state.variants = [{
    id: 'v1', name: 'Backend', fileName: 'backend.pdf', type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1,
  }];
  start();
  await fillOnce();
  expect(state.recordJob).toHaveBeenCalledWith(expect.any(Object), 'filled', null);
  await send('mark-applied');
  expect(state.recordJob).toHaveBeenLastCalledWith(expect.any(Object), 'applied', null);
});

it('fills with the variant picked in the panel and records it for fill and submit', async () => {
  state.variants = [{
    id: 'v1', name: 'Backend', fileName: 'backend.pdf', type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1,
  }];
  const file = { name: 'backend.pdf', type: 'application/pdf', size: 10, dataUrl: 'data:application/pdf;base64,AAAA' };
  state.getVariantFile.mockResolvedValue(file);
  start();
  if (!state.panelFill) throw new Error('The panel loader did not receive fill');
  await vi.waitFor(() => expect(state.panelFill).not.toBeNull());
  await state.panelFill('v1');
  expect(state.getVariantFile).toHaveBeenCalledWith('v1');
  expect(state.recordJob).toHaveBeenCalledWith(expect.any(Object), 'filled', 'v1');
  await send('mark-applied');
  expect(state.recordJob).toHaveBeenLastCalledWith(expect.any(Object), 'applied', 'v1');
});

it('wears a colour picked after the page loaded on its next toast, without a reload', async () => {
  start();
  const host = () => document.querySelector<HTMLElement>('[data-jobfill-ui]');
  await vi.waitFor(() => expect(host()?.dataset.accent).toBe('orchid'));

  state.accent = 'rose';
  await fillOnce();

  await vi.waitFor(() => expect(host()?.dataset.accent).toBe('rose'));
});

// The mocked settings keep `showFloatingButton: true`, as stored settings from an earlier version do.
it('paints no Fill application button on an application form, and still fills, toasts and undoes', async () => {
  const root = start();
  // The host going onto the page is the sign that the form was detected.
  await vi.waitFor(() => expect(document.querySelector('[data-jobfill-ui]')).not.toBeNull());
  const buttons = () => Array.from(root.querySelectorAll('button'), (button) => button.textContent?.trim());
  expect(root.querySelector('.fill, .go, .x')).toBeNull();
  expect(buttons()).toEqual(['Undo fill']);
  expect(undoButton(root).hidden).toBe(true);

  await fillOnce();

  expect(document.querySelector<HTMLElement>('[data-jobfill-ui]')!.dataset.accent).toBe('orchid');
  expect(root.textContent).toContain('Filled 1 field.');
  expect(buttons()).not.toContain('Fill application');
  expect(undoButton(root).hidden).toBe(false);
  undoButton(root).click();
  expect(state.restoreUndo).toHaveBeenCalledOnce();
});

it('puts Undo fill back after the site throws the extension’s element away', async () => {
  vi.useFakeTimers();
  const root = start();
  await fillOnce();
  const host = document.querySelector('[data-jobfill-ui]');
  if (!host) throw new Error('the filler did not mount its UI');

  host.remove();
  // The filler refreshes 700ms after the page changes.
  await vi.advanceTimersByTimeAsync(700);

  expect(host.isConnected).toBe(true);
  expect(undoButton(root).hidden).toBe(false);
});

it('keeps the list of fields that were not undone until it is dismissed', async () => {
  vi.useFakeTimers();
  state.restoreUndo.mockReturnValueOnce({ restored: 1, skipped: [], notUndone: ['Resume/CV'] } as never);
  const root = start();
  await fillOnce();
  undoButton(root).click();

  await vi.advanceTimersByTimeAsync(10 * 60_000);
  // A later message takes the toast slot, not the list's.
  await send('mark-applied');
  expect(root.textContent).toContain('Marked as applied');
  expect(root.textContent).toContain('Not undone, check these: Resume/CV.');

  const dismiss = Array.from(root.querySelectorAll<HTMLButtonElement>('button.act'))
    .find((button) => button.textContent === 'Dismiss');
  if (!dismiss) throw new Error('the list offers no Dismiss button');
  dismiss.click();
  expect(root.textContent).not.toContain('Not undone');
});

it('closes a plain undo toast on its usual timer', async () => {
  vi.useFakeTimers();
  const root = start();
  await fillOnce();
  undoButton(root).click();

  await vi.advanceTimersByTimeAsync(5_999);
  expect(root.textContent).toContain('Put 1 field back');
  await vi.advanceTimersByTimeAsync(1);
  expect(root.textContent).not.toContain('Put 1 field back');
});

it('clears the undo on a SPA navigation', async () => {
  const root = start();
  await fillOnce();
  expect(undoButton(root).hidden).toBe(false);

  history.pushState({}, '', '/next');
  navigation.dispatchEvent(new Event('currententrychange'));

  expect(undoButton(root).hidden).toBe(true);
});

it('clears the undo on submit', async () => {
  const root = start();
  await fillOnce();
  expect(undoButton(root).hidden).toBe(false);

  await send('mark-applied');

  expect(state.recordJob).toHaveBeenCalled();
  expect(undoButton(root).hidden).toBe(true);
});

it('confirms the application was saved when learning answers fails', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  state.learnAnswers.mockRejectedValueOnce(new Error('storage is full'));
  const root = start();

  await send('mark-applied');

  expect(state.recordJob).toHaveBeenCalledOnce();
  expect(root.textContent).toContain('Marked as applied: Developer at Acme.');
  expect(root.textContent).toContain('Couldn’t save your new answers.');
  expect(logged).toHaveBeenCalledOnce();
});

it('removes the navigation listener when the content script is invalidated', async () => {
  const root = start();
  await fillOnce();
  const remove = vi.spyOn(navigation, 'removeEventListener');

  for (const cleanup of state.cleanups.splice(0)) cleanup();

  expect(remove).toHaveBeenCalledWith('currententrychange', expect.any(Function));
  expect(undoButton(root).hidden).toBe(true);
});

it('a stale toast Undo cannot undo a newer fill', async () => {
  const root = start();
  await send('fill');
  const stale = Array.from(root.querySelectorAll<HTMLButtonElement>('button.act'))
    .find((button) => button.textContent === 'Undo fill');
  if (!stale) throw new Error('the first fill offered no Undo toast action');

  await send('fill');
  stale.click();

  expect(state.restoreUndo).not.toHaveBeenCalled();
  expect(root.textContent).toContain('That fill can no longer be undone.');
  expect(undoButton(root).hidden).toBe(false);

  undoButton(root).click();
  expect(state.restoreUndo).toHaveBeenCalledOnce();
});

it.each<[string, () => unknown]>([
  ['the page navigates', () => history.pushState({}, '', '/next')],
  ['the application is submitted', () => send('mark-applied')],
  ['the content script is invalidated', () => { for (const cleanup of state.cleanups.splice(0)) cleanup(); }],
])('installs no undo when %s while the fill is pending', async (_name, interrupt) => {
  Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
  const set = vi.spyOn(globalThis, 'setInterval');
  const root = start();
  let resolveFill!: (value: unknown) => void;
  state.fillPageWithUndo.mockImplementationOnce(() => new Promise((resolve) => { resolveFill = resolve; }) as never);

  const filling = send('fill');
  await vi.waitFor(() => expect(state.fillPageWithUndo).toHaveBeenCalled());
  await interrupt();
  resolveFill({
    report: { filled: 1, needsYou: 0, fields: [] },
    undo: { writes: [], notUndone: ['Field'] },
  });
  await filling;

  expect(undoButton(root).hidden).toBe(true);
  expect(set.mock.calls.filter(([, ms]) => ms === 500)).toEqual([]);
});

it('starts the URL poll only when an undo exists and stops it when cleared', async () => {
  Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
  const set = vi.spyOn(globalThis, 'setInterval');
  const clear = vi.spyOn(globalThis, 'clearInterval');
  const polled = () => set.mock.calls.some(([, ms]) => ms === 500);

  start();
  expect(polled()).toBe(false);

  await fillOnce();
  expect(polled()).toBe(true);

  await send('mark-applied');
  expect(clear).toHaveBeenCalled();
});

it('falls back to watching the URL when the Navigation API is missing', async () => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
  const root = start();
  await fillOnce();
  expect(undoButton(root).hidden).toBe(false);

  history.pushState({}, '', '/next');
  await vi.advanceTimersByTimeAsync(500);

  expect(undoButton(root).hidden).toBe(true);
});

it('counts the form’s fields and the ones it can fill for the popup', async () => {
  state.rows = ['ready', 'confirm', 'missing', 'unknown', 'onPage', 'onPage', 'missing'].map((status, i) => ({ status, target: { required: i < 6 } }));
  start();
  const reply = await new Promise((resolve) => {
    expect(state.listener?.({ type: 'form-info' }, {}, resolve)).toBe(true);
  });
  expect(reply).toEqual({ fields: 7, ready: 2, answered: 2, needed: 2 });
});

it('leaves the form count unanswered in a frame without an application form', () => {
  state.hasForm = false;
  start();
  // Returning nothing lets the frame that does hold the form answer the popup.
  expect(state.listener?.({ type: 'form-info' }, {}, vi.fn())).toBeUndefined();
});

it('reports the highlighter mismatch and highlighted job count in page-info', async () => {
  state.hasForm = false;
  start();
  document.documentElement.setAttribute('data-jobfill-mismatch', '');
  document.body.innerHTML = '<span data-jobfill-linkedin-badge></span><span data-jobfill-linkedin-badge></span>';
  try {
    const info = await send('page-info') as Record<string, unknown>;
    expect(info).toMatchObject({ highlighterMismatch: true, highlighterCount: 2 });
    document.documentElement.removeAttribute('data-jobfill-mismatch');
    const healthy = await send('page-info') as Record<string, unknown>;
    expect(healthy).toMatchObject({ highlighterMismatch: false, highlighterCount: 2 });
  } finally {
    document.documentElement.removeAttribute('data-jobfill-mismatch');
  }
});
