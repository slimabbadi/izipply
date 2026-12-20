import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const state = vi.hoisted(() => ({
  looksLikeApplication: vi.fn(() => true),
  listeners: [] as MutationCallback[],
  observed: [] as MutationObserverInit[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onMessage: { addListener: () => {} },
      sendMessage: vi.fn(async () => undefined),
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
  },
}));
vi.mock('../src/lib/store', () => ({
  getAll: async () => ({
    profile: {}, answers: [], resume: null, coverLetter: null, applications: [],
    settings: DEFAULT_SETTINGS, variants: [], variantLinks: {},
  }),
  getDocumentFile: async () => null,
  getVariantFile: async () => null,
  getSettings: async () => DEFAULT_SETTINGS,
  getApplications: async () => [],
  getAccent: async () => 'teal',
  findApplication: () => undefined,
  recordJob: async () => undefined,
  learnAnswers: async () => 0,
  updateApplication: async () => undefined,
  onChange: () => () => {},
}));
vi.mock('../src/lib/fill', () => ({
  looksLikeApplication: state.looksLikeApplication,
  fillPageWithUndo: async () => ({ report: { filled: 0, needsYou: 0, fields: [] }, undo: { writes: [], notUndone: [] } }),
  captureAnswers: () => [],
  restoreUndo: () => ({ restored: 0, skipped: [], notUndone: [] }),
  describePage: () => [],
}));
vi.mock('../src/content/panel-loader', () => ({
  createPanelLoader: () => ({
    setVisible: vi.fn(), refresh: vi.fn(), destroy: vi.fn(), isOpen: false, open: vi.fn(async () => {}),
  }),
}));

import { startFiller } from '../src/content/filler';

class FakeMutationObserver {
  constructor(callback: MutationCallback) {
    state.listeners.push(callback);
  }
  observe(_target: Node, options?: MutationObserverInit) {
    if (options) state.observed.push(options);
  }
  disconnect() {}
  takeRecords() {
    return [];
  }
}

let cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  state.looksLikeApplication.mockClear();
  state.listeners = [];
  state.observed = [];
  cleanups = [];
  document.body.replaceChildren();
  vi.stubGlobal('MutationObserver', FakeMutationObserver);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function start(flow: boolean) {
  startFiller(
    { onInvalidated: (fn: () => void) => cleanups.push(fn) } as never,
    flow ? { root: () => null } as never : null,
  );
  await vi.advanceTimersByTimeAsync(0);
  state.looksLikeApplication.mockClear();
}

function fire(record: Partial<MutationRecord>, callback: MutationCallback) {
  callback([{ ...record } as MutationRecord], {} as MutationObserver);
}

describe('filler mutation observer', () => {
  it('ignores child-list and attribute mutations originating inside [data-jobfill-ui]', async () => {
    await start(true);
    expect(state.observed[0]?.attributeFilter).toBeDefined();
    const callback = state.listeners[0]!;
    expect(callback).toBeDefined();
    const host = document.createElement('div');
    host.setAttribute('data-jobfill-ui', '');
    const child = document.createElement('span');
    host.append(child);
    document.body.append(host);

    fire({ target: child, type: 'childList' }, callback);
    fire({ target: host, type: 'attributes' }, callback);
    await vi.advanceTimersByTimeAsync(800);
    expect(state.looksLikeApplication).not.toHaveBeenCalled();
  });

  it('still refreshes for a mutation outside the extension UI', async () => {
    await start(false);
    const callback = state.listeners[0]!;
    const outside = document.createElement('div');
    document.body.append(outside);

    fire({ target: outside, type: 'childList' }, callback);
    await vi.advanceTimersByTimeAsync(800);
    expect(state.looksLikeApplication).toHaveBeenCalled();
  });
});
