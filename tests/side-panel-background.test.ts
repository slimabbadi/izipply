import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  messages: [] as ((message: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown)[],
  installed: undefined as undefined | ((details: { reason: string }) => unknown),
  startup: undefined as undefined | (() => unknown),
  command: undefined as undefined | ((command: string, tab?: { windowId?: number }) => unknown),
  sidePanel: undefined as undefined | {
    open?: ReturnType<typeof vi.fn>;
    setPanelBehavior?: ReturnType<typeof vi.fn>;
  },
  createTab: vi.fn(async () => undefined),
  fetch: vi.fn(),
}));

vi.mock('wxt/utils/define-background', () => ({ defineBackground: (main: () => void) => ({ main }) }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => Object.fromEntries(
          (Array.isArray(key) ? key : [key]).map((item) => [item, structuredClone(h.storage.get(item))]),
        ),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
        },
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) h.storage.delete(key);
        },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    tabs: {
      create: h.createTab,
      query: async () => [{ id: 1, windowId: 7 }],
      sendMessage: async () => undefined,
      onActivated: { addListener: () => {}, removeListener: () => {} },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      onRemoved: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      onInstalled: { addListener: (listener: typeof h.installed) => { h.installed = listener; } },
      onStartup: { addListener: (listener: typeof h.startup) => { h.startup = listener; } },
      onMessage: { addListener: (listener: typeof h.messages[number]) => h.messages.push(listener) },
    },
    alarms: {
      get: async () => undefined,
      create: async () => {},
      onAlarm: { addListener: () => {} },
    },
    commands: { onCommand: { addListener: (listener: typeof h.command) => { h.command = listener; } } },
    scripting: { executeScript: async () => [] },
    downloads: { download: async () => 1 },
    get sidePanel() {
      return h.sidePanel;
    },
    action: { setBadgeText: async () => undefined },
  },
}));

const dashboard = { url: 'chrome-extension://abc/dashboard.html' };

async function startBackground() {
  vi.resetModules();
  const { default: background } = await import('../src/entrypoints/background');
  (background as unknown as { main: () => void }).main();
}

function send(message: unknown, sender = dashboard): Promise<unknown> {
  return new Promise((resolve) => {
    for (const listener of h.messages) listener(message, sender, resolve);
  });
}

beforeEach(() => {
  h.storage.clear();
  h.messages.length = 0;
  h.installed = undefined;
  h.startup = undefined;
  h.command = undefined;
  h.sidePanel = {
    open: vi.fn(async () => {}),
    setPanelBehavior: vi.fn(async () => {}),
  };
  h.createTab.mockClear();
  h.fetch.mockReset();
  vi.stubGlobal('fetch', h.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('opens the side panel from the open-side-panel command with the active tab’s window', async () => {
  await startBackground();
  h.command?.('open-side-panel', { windowId: 9 });
  await vi.waitFor(() => expect(h.sidePanel?.open).toHaveBeenCalledExactlyOnceWith({ windowId: 9 }));
});

it('syncs setPanelBehavior on install and startup from the local setting', async () => {
  await startBackground();
  h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: false }));

  h.storage.set('settings', { ...DEFAULT_SETTINGS, openSidePanelOnClick: true });
  h.sidePanel?.setPanelBehavior?.mockClear();
  h.startup?.();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
});

it('saves the setting locally and syncs setPanelBehavior on a settings update, never touching the server', async () => {
  await startBackground();
  const reply = await send({ type: 'update-settings', patch: { openSidePanelOnClick: true } });
  expect(reply).toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ openSidePanelOnClick: true });
  expect(h.storage.get('syncState')).toBeUndefined();
  expect(h.fetch).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
});

it('syncs setPanelBehavior after a backup restore commits its settings', async () => {
  await startBackground();
  const backup = {
    profile: {},
    experience: [],
    education: [],
    resume: null,
    coverLetter: null,
    answers: [],
    applications: [],
    variants: [],
    variantLinks: {},
    settings: { ...DEFAULT_SETTINGS, openSidePanelOnClick: true },
  };
  const restoreId = 'restore-side-panel';
  const part = await send({
    type: 'restore-part', restoreId, index: 0, part: { kind: 'text', text: JSON.stringify(backup) },
  });
  expect(part).toBeUndefined();
  const reply = await send({ type: 'restore-commit', restoreId, parts: 1 });
  expect(reply).toMatchObject({ ok: true, counts: expect.any(Object) });
  expect(h.storage.get('settings')).toMatchObject({ openSidePanelOnClick: true });
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
});

it('keeps installing and saving settings when the sidePanel API is missing', async () => {
  h.sidePanel = undefined;
  await startBackground();
  h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.createTab).toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#welcome' }));
  await expect(send({ type: 'update-settings', patch: { openSidePanelOnClick: true } })).resolves.toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ openSidePanelOnClick: true });
});

it('logs a refused setPanelBehavior without failing the settings update', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  h.sidePanel = {
    open: vi.fn(async () => {}),
    setPanelBehavior: vi.fn(async () => { throw new Error('behavior refused'); }),
  };
  await startBackground();
  await expect(send({ type: 'update-settings', patch: { openSidePanelOnClick: true } })).resolves.toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ openSidePanelOnClick: true });
  await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(
    'izipply: couldn’t update the side panel click behavior:',
    expect.any(Error),
  ));
});
