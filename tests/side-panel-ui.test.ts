import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelFieldRow, PanelState } from '../src/content/panel-state';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { JobInfo } from '../src/lib/types';

interface FakePort {
  name: string;
  onMessage: { addListener: (fn: (message: unknown) => void) => void; removeListener: (fn: (message: unknown) => void) => void };
  onDisconnect: { addListener: (fn: () => void) => void; removeListener: (fn: () => void) => void };
  disconnect: ReturnType<typeof vi.fn>;
  postMessage: (message: unknown) => void;
  push: (message: unknown) => void;
}

interface Tab {
  id: number;
  windowId: number;
}

const h = vi.hoisted(() => {
  const storage = new Map<string, unknown>();
  const storageListeners = new Set<(changes: Record<string, unknown>, area: string) => void>();
  const tabActivated = new Set<(info: { tabId: number; windowId: number }) => void>();
  const tabUpdated = new Set<(tabId: number, change: { status?: string; url?: string }) => void>();
  const tabRemoved = new Set<(tabId: number) => void>();
  const ports: { tabId: number; info: { name?: string; frameId?: number }; port: FakePort }[] = [];
  const sentToTabs: { tabId: number; message: unknown; options: unknown }[] = [];
  const sentToBackground: unknown[] = [];

  function makePort(): FakePort {
    const messageListeners = new Set<(message: unknown) => void>();
    const disconnectListeners = new Set<() => void>();
    const port: FakePort = {
      name: '',
      onMessage: {
        addListener: (fn) => messageListeners.add(fn),
        removeListener: (fn) => messageListeners.delete(fn),
      },
      onDisconnect: {
        addListener: (fn) => disconnectListeners.add(fn),
        removeListener: (fn) => disconnectListeners.delete(fn),
      },
      disconnect: vi.fn(() => {
        for (const fn of [...disconnectListeners]) fn();
      }),
      postMessage: () => {},
      push: (message) => {
        for (const fn of [...messageListeners]) fn(message);
      },
    };
    return port;
  }

  const state = {
    storage,
    storageListeners,
    tabActivated,
    tabUpdated,
    tabRemoved,
    ports,
    sentToTabs,
    sentToBackground,
    activeTabId: 1 as number | null,
    windowId: 7,
    pageInfo: undefined as unknown,
    formInfo: undefined as unknown,
    panelState: undefined as undefined | ((tabId: number, message: { variantId?: string | null }) => Promise<PanelState> | PanelState),
    sidePanel: undefined as undefined | {
      open?: (options: { windowId: number }) => Promise<void> | void;
      setPanelBehavior?: (behavior: { openPanelOnActionClick: boolean }) => Promise<void> | void;
    },
    permission: true,
    permissionListeners: new Set<() => void>(),
    createTab: vi.fn(async (_details: { url: string }) => undefined),
    executeScript: vi.fn(async (_details: unknown): Promise<unknown> => []),
    write: async (items: Record<string, unknown>) => {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: structuredClone(storage.get(key)), newValue: structuredClone(value) };
        storage.set(key, structuredClone(value));
      }
      for (const listener of storageListeners) listener(changes, 'local');
    },
    queryTabs: async (info?: { active?: boolean; windowId?: number }): Promise<Tab[]> => {
      if (state.activeTabId == null) return [];
      if (info?.windowId != null && info.windowId !== state.windowId) return [];
      if (info?.active) return [{ id: state.activeTabId, windowId: state.windowId }];
      return [];
    },
    onTabMessage: async (_tabId: number, _message: { type?: string; variantId?: string | null }): Promise<unknown> => undefined,
    tabsSendMessage: vi.fn((tabId: number, message: unknown, options?: unknown) => {
      sentToTabs.push({ tabId, message, options });
      return state.onTabMessage(tabId, message as { type?: string });
    }),
    tabsConnect: vi.fn((tabId: number, info?: { name?: string; frameId?: number }) => {
      const port = makePort();
      port.name = info?.name ?? '';
      ports.push({ tabId, info: info ?? {}, port });
      return port;
    }),
    runtimeSendMessage: vi.fn(async (message: unknown) => {
      sentToBackground.push(message);
      const msg = message as Record<string, unknown>;
      if (msg.type === 'sync-status') return { url: '', enabled: false, pending: 0, pendingIds: [] };
      if (msg.type === 'update-settings') {
        const patch = msg.patch as object;
        const current = (storage.get('settings') as object | undefined) ?? {};
        await state.write({ settings: { ...DEFAULT_SETTINGS, ...current, ...patch } });
        return undefined;
      }
      if (msg.type === 'update-profile') {
        const fields = msg.fields as object;
        const current = (storage.get('profile') as object | undefined) ?? {};
        await state.write({ profile: { ...current, ...fields } });
        return undefined;
      }
      if (msg.type === 'edit-answer') {
        const edit = msg.edit as { kind: string; id: string; question?: string; answer?: string };
        if (edit.kind === 'set') {
          const current = (storage.get('answers') as { id: string }[] | undefined) ?? [];
          await state.write({
            answers: [...current.filter((answer) => answer.id !== edit.id), {
              id: edit.id, question: edit.question, answer: edit.answer, updatedAt: Date.now(),
            }],
          });
        }
        return 1;
      }
      if (msg.type === 'open-dashboard') return true;
      return undefined;
    }),
  };
  return state;
});

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => Object.fromEntries(
          (Array.isArray(key) ? key : [key]).map((item) => [item, structuredClone(h.storage.get(item))]),
        ),
        set: async (items: Record<string, unknown>) => h.write(items),
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) h.storage.delete(key);
        },
      },
      onChanged: {
        addListener: (fn: Parameters<typeof h.storageListeners.add>[0]) => h.storageListeners.add(fn),
        removeListener: (fn: Parameters<typeof h.storageListeners.add>[0]) => h.storageListeners.delete(fn),
      },
    },
    tabs: {
      query: (info?: { active?: boolean; windowId?: number }) => h.queryTabs(info),
      create: h.createTab,
      sendMessage: h.tabsSendMessage,
      connect: h.tabsConnect,
      onActivated: {
        addListener: (fn: Parameters<typeof h.tabActivated.add>[0]) => h.tabActivated.add(fn),
        removeListener: (fn: Parameters<typeof h.tabActivated.add>[0]) => h.tabActivated.delete(fn),
      },
      onUpdated: {
        addListener: (fn: Parameters<typeof h.tabUpdated.add>[0]) => h.tabUpdated.add(fn),
        removeListener: (fn: Parameters<typeof h.tabUpdated.add>[0]) => h.tabUpdated.delete(fn),
      },
      onRemoved: {
        addListener: (fn: Parameters<typeof h.tabRemoved.add>[0]) => h.tabRemoved.add(fn),
        removeListener: (fn: Parameters<typeof h.tabRemoved.add>[0]) => h.tabRemoved.delete(fn),
      },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      sendMessage: h.runtimeSendMessage,
    },
    alarms: { create: async () => {}, get: async () => undefined, clear: async () => true },
    action: { setBadgeText: async () => undefined },
    scripting: { executeScript: h.executeScript },
    permissions: {
      contains: async () => h.permission,
      request: async () => h.permission,
      onAdded: {
        addListener: (fn: () => void) => h.permissionListeners.add(fn),
        removeListener: (fn: () => void) => h.permissionListeners.delete(fn),
      },
      onRemoved: {
        addListener: (fn: () => void) => h.permissionListeners.add(fn),
        removeListener: (fn: () => void) => h.permissionListeners.delete(fn),
      },
    },
    get sidePanel() {
      return h.sidePanel;
    },
  },
}));

import { SidePanel } from '../src/entrypoints/sidepanel/SidePanel';
import { SidePanelFields } from '../src/entrypoints/sidepanel/SidePanelFields';
import { Popup, PopupView } from '../src/entrypoints/popup/Popup';
import { SettingsPage } from '../src/entrypoints/dashboard/SettingsPage';
import type { StoreData } from '../src/ui/useStore';

const job: JobInfo = {
  company: 'Acme', title: 'Backend Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
  urlKey: 'jobs.acme.test/1', source: 'Greenhouse',
};

function makeRow(question: string, patch: Partial<PanelFieldRow> = {}): PanelFieldRow {
  return {
    ref: 'r1',
    kind: 'text',
    question,
    key: null,
    value: '',
    shownValue: '',
    pageValue: '',
    copyValue: '',
    status: 'ready',
    choices: [],
    source: 'Not in your profile',
    required: false,
    multiline: false,
    ...patch,
  };
}

function makeState(rows: PanelFieldRow[], patch: Partial<PanelState> = {}): PanelState {
  return {
    job: { company: job.company, title: job.title, location: job.location, url: job.url, urlKey: job.urlKey, source: job.source },
    rows,
    report: null,
    ...patch,
  };
}

function defaultTabMessage(tabId: number, message: { type?: string; variantId?: string | null }): Promise<unknown> {
  if (message.type === 'page-info') return Promise.resolve(h.pageInfo);
  if (message.type === 'form-info') return Promise.resolve(h.formInfo);
  if (message.type === 'panel-state') {
    return Promise.resolve(h.panelState ? h.panelState(tabId, message) : makeState([]));
  }
  if (message.type === 'panel-reveal') return Promise.resolve(true);
  if (message.type === 'fill') return Promise.resolve({ filled: 1, needsYou: 0 });
  if (message.type === 'open-panel') return Promise.resolve(true);
  return Promise.resolve(undefined);
}

let root: Root | undefined;
let container: HTMLElement;

async function render(element: ReturnType<typeof createElement>) {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root?.render(element));
  await act(async () => {});
}

async function rerender(element: ReturnType<typeof createElement>) {
  await act(async () => root?.render(element));
  await act(async () => {});
}

async function settle(check: () => void) {
  for (let tries = 0; tries < 100; tries++) {
    try {
      return check();
    } catch {
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
  }
  check();
}

const text = () => container.textContent ?? '';
const button = (label: string) => [...container.querySelectorAll('button')].find((el) => el.textContent === label);
const click = (label: string) => act(async () => {
  const el = button(label);
  if (!el) throw new Error(`no button "${label}"`);
  el.click();
});

async function blur(el: Element, value: string) {
  await act(async () => {
    const field = el as HTMLElement;
    field.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();
  });
}

function settingsData(patch: Partial<StoreData['settings']> = {}): StoreData {
  return {
    profile: {}, experience: [], education: [], resume: null, coverLetter: null,
    variants: [], variantLinks: {}, resumeText: '', answers: [], applications: [],
    settings: { ...DEFAULT_SETTINGS, dailyGoalPrompt: false, ...patch },
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.storage.clear();
  h.storageListeners.clear();
  h.tabActivated.clear();
  h.tabUpdated.clear();
  h.tabRemoved.clear();
  h.ports.length = 0;
  h.sentToTabs.length = 0;
  h.sentToBackground.length = 0;
  h.activeTabId = 1;
  h.windowId = 7;
  h.pageInfo = { job, hasForm: true };
  h.formInfo = { fields: 2, ready: 2 };
  h.panelState = undefined;
  h.sidePanel = undefined;
  h.permission = true;
  h.permissionListeners.clear();
  h.createTab.mockClear();
  h.executeScript.mockReset().mockResolvedValue([]);
  h.tabsSendMessage.mockClear();
  h.tabsConnect.mockClear();
  h.runtimeSendMessage.mockClear();
  h.onTabMessage = defaultTabMessage;
  h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: false });
  h.storage.set('profile', { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' });
  vi.spyOn(window, 'close').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  h.storageListeners.clear();
  h.tabActivated.clear();
  h.tabUpdated.clear();
  h.tabRemoved.clear();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SidePanel tabs', () => {
  it('switches between Page and Fields with the keyboard and lazy-loads Fields only when opened', async () => {
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('Acme'));
    const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const panel = (id: string) => container.querySelector<HTMLElement>(`#sidepanel-panel-${id}`)!;
    expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Side panel');
    expect(tabs().map((tab) => tab.textContent)).toEqual(['Page', 'Fields']);
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1]);
    expect(panel('page').hidden).toBe(false);
    expect(panel('fields').hidden).toBe(true);
    expect(h.tabsSendMessage.mock.calls.some(([, message]) => (message as { type: string }).type === 'panel-state')).toBe(false);

    await click('Fields');
    await settle(() => expect(text()).toContain('No form fields on this page.'));
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(panel('page').hidden).toBe(true);
    expect(panel('fields').hidden).toBe(false);
    expect(h.tabsSendMessage.mock.calls.some(([tabId, message, options]) =>
      tabId === 1
      && (message as { type: string }).type === 'panel-state'
      && (options as { frameId?: number }).frameId === 0)).toBe(true);

    const [pageTab, fieldsTab] = tabs();
    fieldsTab!.focus();
    await act(async () => {
      fieldsTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(pageTab!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(pageTab);

    await act(async () => {
      pageTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(fieldsTab!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(fieldsTab);

    await act(async () => {
      fieldsTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(pageTab!.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      pageTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(fieldsTab!.getAttribute('aria-selected')).toBe('true');
  });

  it('follows the host window’s active tab across activation, navigation and removal, and cleans up listeners', async () => {
    let tab2PageReads = 0;
    h.onTabMessage = async (tabId, message) => {
      if (message.type === 'page-info') {
        const company = tabId === 1 ? 'First Co' : tabId === 2 && ++tab2PageReads === 1 ? 'Second Co' : 'Third Co';
        return { job: { ...job, company }, hasForm: true };
      }
      if (message.type === 'form-info') return { fields: 1, ready: 1 };
      return defaultTabMessage(tabId, message);
    };
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('First Co'));

    h.activeTabId = 2;
    await act(async () => {
      for (const listener of h.tabActivated) listener({ tabId: 2, windowId: 7 });
    });
    await settle(() => expect(text()).toContain('Second Co'));
    expect(h.tabsSendMessage.mock.calls.some(([tabId, message, options]) =>
      tabId === 2
      && (message as { type: string }).type === 'page-info'
      && (options as { frameId?: number }).frameId === 0)).toBe(true);

    await act(async () => {
      for (const listener of h.tabUpdated) listener(2, { status: 'complete', url: 'https://second.example/next' });
    });
    await settle(() => expect(text()).toContain('Third Co'));

    // Another window's activation does not move this side panel.
    const callsBefore = h.tabsSendMessage.mock.calls.length;
    await act(async () => {
      for (const listener of h.tabActivated) listener({ tabId: 99, windowId: 8 });
    });
    expect(h.tabsSendMessage.mock.calls.length).toBe(callsBefore);

    h.activeTabId = 1;
    await act(async () => {
      for (const listener of h.tabRemoved) listener(2);
    });
    await settle(() => expect(text()).toContain('First Co'));
    expect(h.tabActivated.size).toBeGreaterThan(0);
    expect(h.storageListeners.size).toBeGreaterThan(0);

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    expect(h.tabActivated.size).toBe(0);
    expect(h.tabUpdated.size).toBe(0);
    expect(h.tabRemoved.size).toBe(0);
    expect(h.storageListeners.size).toBe(0);
  });
});

describe('SidePanelFields', () => {
  it('ignores a stale tab response and keeps the new tab’s port', async () => {
    let resolveFirst: (state: PanelState) => void = () => {};
    const first = new Promise<PanelState>((resolve) => { resolveFirst = resolve; });
    h.onTabMessage = async (tabId, message) => {
      if (message.type !== 'panel-state') return defaultTabMessage(tabId, message);
      if (tabId === 1) return first;
      return makeState([makeRow('Second page field', { ref: 'r2', status: 'unknown' })]);
    };
    await render(createElement(SidePanelFields, { tabId: 1, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(h.tabsSendMessage).toHaveBeenCalled());

    await rerender(createElement(SidePanelFields, { tabId: 2, tabRevision: 1, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Second page field'));
    expect(h.ports).toHaveLength(1);
    expect(h.ports[0]!.tabId).toBe(2);
    expect(h.ports[0]!.info).toEqual({ name: 'izipply-panel', frameId: 0 });

    await act(async () => { resolveFirst(makeState([makeRow('Old page field', { ref: 'r1', status: 'unknown' })])); });
    await act(async () => { await first; });
    expect(text()).toContain('Second page field');
    expect(text()).not.toContain('Old page field');
    expect(h.ports).toHaveLength(1);
  });

  it('shows Last fill read-only from the port, then clears stale rows, Last fill and the old port on a restricted tab', async () => {
    const state = makeState([
      makeRow('Email address', { ref: 'r1', key: 'email', value: 'ada@example.com', copyValue: 'ada@example.com', source: 'Profile: Email' }),
    ]);
    h.onTabMessage = async (tabId, message) => {
      if (message.type !== 'panel-state') return defaultTabMessage(tabId, message);
      if (tabId === 1) return state;
      throw new Error('Could not establish connection. Receiving end does not exist.');
    };
    await render(createElement(SidePanelFields, { tabId: 1, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Email address'));
    expect(h.ports).toHaveLength(1);
    const firstPort = h.ports[0]!.port;
    await act(async () => {
      firstPort.push({
        type: 'last-fill',
        lastFill: {
          filled: 1,
          needsYou: 0,
          headline: '1 field filled.',
          groups: [{ title: 'Changed', entries: [{ label: 'Email address', source: 'Profile: Email' }], more: 0 }],
        },
      });
    });
    await settle(() => expect(text()).toContain('Last fill'));
    const lastFill = container.querySelector('[data-part="last-fill"]')!;
    expect(lastFill.textContent).toContain('Profile: Email');
    expect(lastFill.querySelector('button, input')).toBeNull();
    expect(JSON.stringify([...h.storage.keys()])).not.toContain('lastFill');

    h.executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    await rerender(createElement(SidePanelFields, { tabId: 2, tabRevision: 1, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Can’t read this page'));
    await settle(() => expect(text()).not.toContain('Email address'));
    expect(text()).toContain('Browser pages and the Chrome Web Store are off-limits');
    expect(text()).not.toContain('Last fill');
    expect(firstPort.disconnect).toHaveBeenCalled();
    expect(h.ports).toHaveLength(1);
    expect(h.executeScript).toHaveBeenCalledWith({
      target: { tabId: 2, frameIds: [0] },
      files: ['/content-scripts/panel.js'],
    });
  });

  it('treats a pre-install tab where the lazy panel script finds no filler as unreachable', async () => {
    h.onTabMessage = async () => { throw new Error('Receiving end does not exist.'); };
    h.executeScript.mockResolvedValue([{ result: false }]);
    await render(createElement(SidePanelFields, { tabId: 4, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Can’t read this page'));
    expect(h.ports).toHaveLength(0);
    expect(text()).not.toContain('Last fill');
  });

  it('injects the lazy panel script when content.js is present but has no field handler yet', async () => {
    let reads = 0;
    h.onTabMessage = async (tabId, message) => {
      if (message.type === 'panel-state') {
        reads++;
        return reads === 1 ? undefined : makeState([makeRow('Injected field', { ref: 'r9', status: 'unknown' })]);
      }
      return defaultTabMessage(tabId, message);
    };
    h.executeScript.mockResolvedValue([{ result: true }]);
    await render(createElement(SidePanelFields, { tabId: 3, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Injected field'));
    expect(h.executeScript).toHaveBeenCalledWith({
      target: { tabId: 3, frameIds: [0] },
      files: ['/content-scripts/panel.js'],
    });
    expect(reads).toBe(2);
    expect(h.ports).toHaveLength(1);
  });

  it('fills with the picked variant, reveals, copies, previews an unsupported report, and edits inline', async () => {
    const copy = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
    h.storage.set('variants', [
      { id: 'v1', name: 'Backend', fileName: 'backend.pdf', type: 'application/pdf', size: 1, createdAt: 1, updatedAt: 1 },
      { id: 'v2', name: 'Frontend', fileName: 'frontend.pdf', type: 'application/pdf', size: 1, createdAt: 2, updatedAt: 2 },
    ]);
    h.storage.set('answers', [{ id: 'a1', question: 'Notice period', answer: '2 weeks', updatedAt: 1 }]);
    h.onTabMessage = async (tabId, message) => {
      if (message.type === 'panel-state') {
        return makeState([
          makeRow('Email address', {
            ref: 'r1', key: 'email', value: 'ada@example.com', shownValue: 'ada@example.com',
            copyValue: 'ada@example.com', source: 'Profile: Email', status: 'missing',
          }),
          makeRow('City', {
            ref: 'r4', key: 'city', value: 'Berlin', shownValue: 'Berlin', copyValue: 'Berlin',
            source: 'Profile: City', status: 'ready',
          }),
          makeRow('Notice period', { ref: 'r2', status: 'unknown', answer: { id: 'a1', answer: '2 weeks' } }),
          makeRow('Resume/CV', { ref: 'r3', kind: 'file', document: 'resume', status: 'missing' }),
        ]);
      }
      if (message.type === 'panel-reveal') return true;
      if (message.type === 'fill') return { filled: 1, needsYou: 0 };
      return defaultTabMessage(tabId, message);
    };
    await render(createElement(SidePanelFields, { tabId: 1, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Email address'));
    expect(h.tabsSendMessage.mock.calls.some(([, message]) =>
      (message as { type: string; variantId?: string }).type === 'panel-state'
      && (message as { variantId?: string }).variantId === 'v1')).toBe(true);

    const picker = container.querySelector<HTMLSelectElement>('#sidepanel-variant')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(picker, 'v2');
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([, message]) =>
      (message as { type: string; variantId?: string }).type === 'panel-state'
      && (message as { variantId?: string }).variantId === 'v2')).toBe(true));

    await click('Fill empty fields');
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([tabId, message]) =>
      tabId === 1
      && (message as { type: string; variantId?: string }).type === 'fill'
      && (message as { variantId?: string }).variantId === 'v2')).toBe(true));
    await settle(() => expect(text()).toContain('Filled 1 fields.'));

    const emailFieldRow = [...container.querySelectorAll('li')].find((row) => row.textContent?.includes('Email address'))!;
    await act(async () => {
      [...emailFieldRow.querySelectorAll('button')].find((el) => el.textContent === 'Go to field')!.click();
    });
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([tabId, message, options]) =>
      tabId === 1
      && (message as { type: string; ref?: string }).type === 'panel-reveal'
      && (message as { ref?: string }).ref === 'r1'
      && (options as { frameId?: number }).frameId === 0)).toBe(true));

    await click('Copy');
    await settle(() => expect(copy).toHaveBeenCalledWith('ada@example.com'));
    await settle(() => expect(text()).toContain('Copied Email address'));

    // Inline profile and saved-answer edits use the same store messages as the dashboard.
    const profileInput = container.querySelector<HTMLInputElement>('input[aria-label="Your answer for Email address"]')!;
    await blur(profileInput, 'new@example.com');
    await settle(() => expect(h.sentToBackground).toContainEqual({
      type: 'update-profile', fields: { email: 'new@example.com' },
    }));
    const answerInput = container.querySelector<HTMLInputElement>('input[aria-label="Your answer for Notice period"]')!;
    await blur(answerInput, '1 month');
    await settle(() => expect(h.sentToBackground).toContainEqual({
      type: 'edit-answer', edit: { kind: 'set', id: 'a1', question: 'Notice period', answer: '1 month' },
    }));
    const fileInput = container.querySelector<HTMLInputElement>('input[aria-label="Your answer for Resume/CV"]')!;
    const file = new File(['%PDF-1.4'], 'new-cv.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle(() => expect(h.storage.get('resume')).toMatchObject({
      name: 'new-cv.pdf',
      type: 'application/pdf',
      size: 8,
    }));
  });

  it('previews the unsupported-form report without any way to send it', async () => {
    h.onTabMessage = async (tabId, message) => {
      if (message.type === 'panel-state') {
        return makeState([], {
          report: {
            kind: 'unsupported-form',
            domain: 'apply.example.com',
            language: 'en',
            formControls: 2,
            extensionVersion: '1.2.3',
          },
        });
      }
      return defaultTabMessage(tabId, message);
    };
    await render(createElement(SidePanelFields, { tabId: 1, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Report preview'));
    const report = container.querySelector('[data-part="report"]')!;
    expect(report.querySelector('pre')?.textContent).toContain('"formControls": 2');
    expect(report.textContent).toContain('never what you typed');
    expect(report.querySelector('button, input')).toBeNull();
  });
});

describe('Popup side panel button', () => {
  it('opens the side panel straight from the click and closes the popup only after it resolves', async () => {
    let release: () => void = () => {};
    const open = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    h.sidePanel = { open };
    await render(createElement(Popup));
    await settle(() => expect(button('Open in side panel')).toBeDefined());
    expect(button('Open field panel')).toBeDefined();
    await settle(() => expect(h.tabsSendMessage).toHaveBeenCalled());

    await act(async () => { button('Open in side panel')!.click(); });
    expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 7 });
    expect(window.close).not.toHaveBeenCalled();
    await act(async () => { release(); await Promise.resolve(); });
    await settle(() => expect(window.close).toHaveBeenCalledTimes(1));
  });

  it('stays open and reports an error when the side panel cannot open', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.sidePanel = { open: vi.fn(async () => { throw new Error('no gesture'); }) };
    await render(createElement(Popup));
    await settle(() => expect(button('Open in side panel')).toBeDefined());
    await click('Open in side panel');
    await settle(() => expect(text()).toContain('Couldn’t open the side panel. Try again.'));
    expect(window.close).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
  });

  it('hides the button when the sidePanel API is absent, and never shows it in the side panel view', async () => {
    h.sidePanel = undefined;
    await render(createElement(Popup));
    await settle(() => expect(button('Open field panel')).toBeDefined());
    expect(button('Open in side panel')).toBeUndefined();

    h.sidePanel = { open: vi.fn(async () => {}) };
    await rerender(createElement(PopupView, { mode: 'sidepanel', tabId: 1, windowId: 7, revision: 0 }));
    await settle(() => expect(text()).toContain('Acme'));
    expect(button('Open in side panel')).toBeUndefined();
    await click('Open dashboard');
    expect(window.close).not.toHaveBeenCalled();
    expect(h.createTab).toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#' });
  });
});

describe('Settings side panel toggle', () => {
  it('is hidden when the sidePanel API is absent, and saves the local setting when present', async () => {
    h.sidePanel = undefined;
    await render(createElement(SettingsPage, { data: settingsData() }));
    await settle(() => expect(text()).toContain('Filling forms'));
    expect(container.querySelector('input[type="checkbox"]')).toBeDefined();
    expect(text()).not.toContain('Open the side panel when clicking the toolbar icon');
    expect(text()).not.toContain('opens the side panel');

    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    await rerender(createElement(SettingsPage, { data: settingsData({ openSidePanelOnClick: false }) }));
    await settle(() => expect(text()).toContain('Open the side panel when clicking the toolbar icon'));
    const toggle = [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Open the side panel when clicking the toolbar icon'))!
      .querySelector('input')!;
    expect(toggle.checked).toBe(false);
    await act(async () => { toggle.click(); });
    await settle(() => expect(h.sentToBackground).toContainEqual({
      type: 'update-settings', patch: { openSidePanelOnClick: true },
    }));
  });
});
