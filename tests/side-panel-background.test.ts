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
  sendTab: vi.fn(async () => undefined),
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
      sendMessage: h.sendTab,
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
  h.sendTab.mockClear();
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

it('opens the side panel on a fresh install by default', async () => {
  await startBackground();
  h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
  await vi.waitFor(() => expect(h.createTab).toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#welcome' }));
});

it('moves an existing install that stored the old false setting to the side panel on update', async () => {
  for (const old of [false, true]) {
    h.storage.clear();
    h.storage.set('settings', { ...DEFAULT_SETTINGS, openSidePanelOnClick: old });
    h.sidePanel?.setPanelBehavior?.mockClear();
    await startBackground();
    h.installed?.({ reason: 'update' });
    await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
    expect(h.createTab).not.toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#welcome' });
  }
});

it('keeps the popup on startup only for an owner who chose the popup, and the side panel otherwise', async () => {
  h.storage.set('settings', { ...DEFAULT_SETTINGS, toolbarOpens: 'popup' });
  await startBackground();
  h.startup?.();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: false }));

  h.storage.clear();
  h.sidePanel?.setPanelBehavior?.mockClear();
  await startBackground();
  h.startup?.();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
});

it('saves the toolbar setting locally and syncs setPanelBehavior on a settings update, never touching the server', async () => {
  await startBackground();
  const reply = await send({ type: 'update-settings', patch: { toolbarOpens: 'popup' } });
  expect(reply).toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ toolbarOpens: 'popup' });
  expect(h.storage.get('syncState')).toBeUndefined();
  expect(h.fetch).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: false }));

  await send({ type: 'update-settings', patch: { toolbarOpens: 'sidepanel' } });
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: true }));
});

it('ignores the old openSidePanelOnClick key on a settings update', async () => {
  await startBackground();
  await send({ type: 'update-settings', patch: { openSidePanelOnClick: true } });
  const settings = h.storage.get('settings') as Record<string, unknown>;
  expect(settings.toolbarOpens).toBe('sidepanel');
  expect(settings).not.toHaveProperty('openSidePanelOnClick');
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true }));
});

async function restore(settings: Record<string, unknown>, extra: Record<string, unknown> = {}) {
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
    settings,
    ...extra,
  };
  const restoreId = `restore-side-panel-${Math.random()}`;
  const part = await send({
    type: 'restore-part', restoreId, index: 0, part: { kind: 'text', text: JSON.stringify(backup) },
  });
  expect(part).toBeUndefined();
  return send({ type: 'restore-commit', restoreId, parts: 1 });
}

it('ignores the old key in a restored old backup and defaults it to the side panel', async () => {
  await startBackground();
  for (const old of [true, false]) {
    const reply = await restore({ dailyGoal: 9, openSidePanelOnClick: old });
    expect(reply).toMatchObject({ ok: true, counts: expect.any(Object) });
    const settings = h.storage.get('settings') as Record<string, unknown>;
    expect(settings).toMatchObject({ toolbarOpens: 'sidepanel', dailyGoal: 9 });
    expect(settings).not.toHaveProperty('openSidePanelOnClick');
    await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: true }));
  }
});

it('restores a new backup’s popup choice and syncs setPanelBehavior after the restore commits', async () => {
  await startBackground();
  const reply = await restore({ ...DEFAULT_SETTINGS, toolbarOpens: 'popup' });
  expect(reply).toMatchObject({ ok: true, counts: expect.any(Object) });
  expect(h.storage.get('settings')).toMatchObject({ toolbarOpens: 'popup' });
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: false }));
});

it('doesn’t take a restored backup, even one that says so, as the owner’s agreement', async () => {
  await startBackground();
  h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.storage.get('consent')).toBe(false));
  expect(await restore({ ...DEFAULT_SETTINGS, consent: true }, { consent: true })).toMatchObject({ ok: true });
  h.installed?.({ reason: 'update' });
  h.startup?.();
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalledTimes(4));
  expect(h.storage.get('consent')).toBe(false);
});

it('opens the welcome page from the fill shortcut until the owner agrees, then fills', async () => {
  await startBackground();
  h.command?.('fill-form');
  await vi.waitFor(() => expect(h.createTab).toHaveBeenCalledExactlyOnceWith({ url: 'chrome-extension://abc/dashboard.html#welcome' }));
  expect(h.sendTab).not.toHaveBeenCalled();
  h.storage.set('consent', true);
  h.command?.('fill-form');
  await vi.waitFor(() => expect(h.sendTab).toHaveBeenCalledExactlyOnceWith(1, { type: 'fill' }));
});

it('keeps an existing install working after an update without asking', async () => {
  h.storage.set('settings', { ...DEFAULT_SETTINGS });
  await startBackground();
  h.installed?.({ reason: 'update' });
  await vi.waitFor(() => expect(h.storage.get('consent')).toBe(true));
  await vi.waitFor(() => expect(h.sidePanel?.setPanelBehavior).toHaveBeenCalled());
  expect(h.createTab).not.toHaveBeenCalled();
});

it('keeps installing and saving settings when the sidePanel API is missing', async () => {
  h.sidePanel = undefined;
  await startBackground();
  h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.createTab).toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#welcome' }));
  await expect(send({ type: 'update-settings', patch: { toolbarOpens: 'popup' } })).resolves.toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ toolbarOpens: 'popup' });
});

it('logs a refused setPanelBehavior without failing the settings update', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  h.sidePanel = {
    open: vi.fn(async () => {}),
    setPanelBehavior: vi.fn(async () => { throw new Error('behavior refused'); }),
  };
  await startBackground();
  await expect(send({ type: 'update-settings', patch: { toolbarOpens: 'popup' } })).resolves.toBeUndefined();
  expect(h.storage.get('settings')).toMatchObject({ toolbarOpens: 'popup' });
  await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(
    'izipply: couldn’t update the side panel click behavior:',
    expect.any(Error),
  ));
});
