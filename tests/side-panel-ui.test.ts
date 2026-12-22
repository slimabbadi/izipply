import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelFieldRow, PanelState } from '../src/content/panel-state';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Application, JobInfo } from '../src/lib/types';

interface FakePort {
  name: string;
  onMessage: { addListener: (fn: (message: unknown) => void) => void; removeListener: (fn: (message: unknown) => void) => void };
  onDisconnect: { addListener: (fn: () => void) => void; removeListener: (fn: () => void) => void };
  disconnect: ReturnType<typeof vi.fn>;
  postMessage: ReturnType<typeof vi.fn>;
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
      postMessage: vi.fn(),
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
      getLayout?: () => Promise<{ side: 'left' | 'right' }>;
      setPanelBehavior?: (behavior: { openPanelOnActionClick: boolean }) => Promise<void> | void;
    },
    syncStatus: { url: '', enabled: false, pending: 0, pendingIds: [] as string[] },
    permission: true,
    permissionListeners: new Set<() => void>(),
    createTab: vi.fn(async (_details: { url: string }) => undefined),
    setBadge: vi.fn(async (_details: { text: string }) => undefined),
    executeScript: vi.fn(async (_details: unknown): Promise<unknown> => []),
    failEdit: false,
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
      if (msg.type === 'sync-status') return state.syncStatus;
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
      if (msg.type === 'edit-application') {
        if (state.failEdit) throw new Error('storage full');
        const edit = msg.edit as { kind: string; id?: string; patch?: Partial<Application>; job?: JobInfo; status?: Application['status'] };
        const current = (storage.get('applications') as Application[] | undefined) ?? [];
        if (edit.kind === 'record' && edit.job && edit.status) {
          const { job: recorded, status } = edit;
          const at = Date.now();
          await state.write({
            applications: [...current, { ...recorded, id: 'recorded', status, notes: '', createdAt: at, updatedAt: at, history: [{ status, at }] }],
          });
        }
        if (edit.kind === 'update' && edit.id) {
          await state.write({
            applications: current.map((app) => app.id === edit.id
              ? { ...app, ...edit.patch, updatedAt: Date.now() }
              : app),
          });
        }
        return undefined;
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
      getManifest: () => ({ version: '0.9.9' }),
      sendMessage: h.runtimeSendMessage,
    },
    alarms: { create: async () => {}, get: async () => undefined, clear: async () => true },
    action: { setBadgeText: h.setBadge },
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
import { Popup } from '../src/entrypoints/popup/Popup';
import { SettingsPage } from '../src/entrypoints/dashboard/SettingsPage';
import type { StoreData } from '../src/ui/useStore';
import { newerRelease } from '../src/lib/version';

const job: JobInfo = {
  company: 'Acme', title: 'Backend Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
  urlKey: 'jobs.acme.test/1', source: 'Greenhouse',
};

const appBase: Application = {
  id: 'app-1', company: 'Acme', title: 'Backend Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
  urlKey: 'jobs.acme.test/1', source: 'Greenhouse', status: 'applied', appliedAt: Date.now(),
  createdAt: 1, updatedAt: 1, notes: '', history: [{ status: 'applied', at: 1 }],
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
const byLabel = (label: string) => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const click = (label: string) => act(async () => {
  const el = button(label);
  if (!el) throw new Error(`no button "${label}"`);
  el.click();
});
const clickEl = (el: HTMLElement | null) => act(async () => {
  if (!el) throw new Error('no element to click');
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

async function type(el: Element, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(el: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function settingsData(patch: Partial<StoreData['settings']> = {}): StoreData {
  return {
    profile: {}, experience: [], education: [], resume: null, coverLetter: null,
    variants: [], variantLinks: {}, resumeText: '', answers: [], applications: [],
    settings: { ...DEFAULT_SETTINGS, ...patch },
  };
}

function openMenu() {
  return clickEl(byLabel('Menu'));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.storage.clear();
  h.storage.set('consent', true);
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
  h.syncStatus = { url: '', enabled: false, pending: 0, pendingIds: [] };
  h.permission = true;
  h.failEdit = false;
  h.permissionListeners.clear();
  h.createTab.mockClear();
  h.setBadge.mockClear();
  h.executeScript.mockReset().mockResolvedValue([]);
  h.tabsSendMessage.mockClear();
  h.tabsConnect.mockClear();
  h.runtimeSendMessage.mockClear();
  h.onTabMessage = defaultTabMessage;
  h.storage.set('settings', { ...DEFAULT_SETTINGS });
  h.storage.set('profile', { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' });
  vi.spyOn(window, 'close').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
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

it('reads no page until the owner agrees, then follows the open tab without being reopened', async () => {
  h.storage.set('consent', false);
  await render(createElement(SidePanel));
  await settle(() => expect(container.querySelector('h1')?.textContent).toBe('izipply hasn’t started yet'));
  expect(button('Open welcome page')).toBeDefined();
  expect(h.tabsSendMessage).not.toHaveBeenCalled();

  await act(async () => {
    h.storage.set('consent', true);
    for (const listener of h.storageListeners) listener({ consent: { newValue: true } }, 'local');
  });
  await settle(() => expect(h.tabsSendMessage).toHaveBeenCalled());
  expect(text()).not.toContain('izipply hasn’t started yet');
});

describe('SidePanel one scroll', () => {
  it('has no tabs and shows the next step, fields, fit, sent today and new mail in one scroll', async () => {
    h.storage.set('applications', [{ ...appBase, id: 'other-app', company: 'Other Co', title: 'Other Role', url: 'https://other.test/1', urlKey: 'other.test/1' }]);
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.storage.set('waitingNotifications', {
      url: 'https://jobs.example.com', generation: 'g', total: 1,
      events: [{ id: 'e1', type: 'reply', kind: 'interview', company: 'Acme', title: 'Engineer', jobId: 'app-1', at: Date.now() }],
    });
    h.storage.set('resumeText', 'TypeScript and Kubernetes');
    h.pageInfo = { job: { ...job, requirements: ['TypeScript'] }, hasForm: true };
    h.panelState = () => makeState([makeRow('Email address', { status: 'missing' })]);
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('2 of 2 fields covered'));
    await settle(() => expect(text()).toContain('Needs you'));
    await settle(() => expect(text()).toContain('Sent today'));
    await settle(() => expect(container.querySelector('.side-new')).not.toBeNull());
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(h.tabsSendMessage.mock.calls.some(([, message, options]) =>
      (message as { type: string }).type === 'panel-state'
      && (options as { frameId?: number }).frameId === 0)).toBe(true);
    const order = [...container.querySelectorAll('.sidepanel > *, .next-step > *')].map((el) => el.className);
    expect(order).toEqual(['next-step', 'next-head', 'next-content', 'sidepanel-fields', 'side-fit', 'sent-today', 'side-new', 'side-about']);
    expect(h.setBadge).toHaveBeenCalledWith({ text: '' });
  });

  it('loads fields lazily only when the page has a form', async () => {
    h.pageInfo = { job: { ...job, source: '' }, hasForm: false };
    h.formInfo = undefined;
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('No job on this page'));
    expect(container.querySelector('.sidepanel-fields')).toBeNull();
    expect(container.querySelector('.side-new')).toBeNull();
    expect(h.tabsSendMessage.mock.calls.some(([, message]) => (message as { type: string }).type === 'panel-state')).toBe(false);
    expect(container.querySelector('.side-fit')).toBeNull();
  });

  it('keeps loading the layout stable and reads the form only after the page has a form', async () => {
    let finish: (info: unknown) => void = () => {};
    h.pageInfo = new Promise((resolve) => { finish = resolve; });
    await render(createElement(SidePanel));
    expect(text()).toContain('Looking at this page…');
    expect(container.querySelector('.next-step')?.getAttribute('data-state')).toBe('loading');
    expect(button('Fill 2 fields')).toBeUndefined();
    expect(h.tabsSendMessage.mock.calls.some(([, message]) => (message as { type: string }).type === 'panel-state')).toBe(false);
    await act(async () => { finish({ job, hasForm: true }); });
    await settle(() => expect(text()).toContain('2 of 2 fields covered'));
    expect(container.querySelector('.sidepanel-fields')).not.toBeNull();
  });

  it('follows the host window’s active tab across activation, navigation and removal, and cleans up listeners', async () => {
    let tab2PageReads = 0;
    h.onTabMessage = async (tabId, message) => {
      if (message.type === 'page-info') {
        const company = tabId === 1 ? 'First Co' : tabId === 2 && ++tab2PageReads === 1 ? 'Second Co' : 'Third Co';
        return { job: { ...job, company, source: 'Greenhouse' }, hasForm: false };
      }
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

  it('clears the badge again when new mail arrives while the side panel stays open', async () => {
    h.storage.set('waitingNotifications', {
      url: 'https://jobs.example.com', generation: 'g', total: 1,
      events: [{ id: 'e1', type: 'reply', kind: 'interview', company: 'Acme', title: 'Engineer', at: Date.now() }],
    });
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('Acme'));
    h.setBadge.mockClear();
    await act(async () => {
      await h.write({
        waitingNotifications: {
          url: 'https://jobs.example.com', generation: 'g', total: 2,
          events: [
            { id: 'e2', type: 'reply', kind: 'offer', company: 'Newco', title: 'Lead', at: Date.now() },
            { id: 'e1', type: 'reply', kind: 'interview', company: 'Acme', title: 'Engineer', at: Date.now() - 1000 },
          ],
        },
      });
    });
    await settle(() => expect(text()).toContain('Newco'));
    await settle(() => expect(h.setBadge).toHaveBeenCalledWith({ text: '' }));
    expect(h.storage.get('notificationSeen')).toEqual(expect.arrayContaining(['e1', 'e2']));
  });

  it('groups fields into open Needs you and closed Ready and Already filled with counts', async () => {
    h.pageInfo = { job, hasForm: true };
    h.formInfo = { fields: 5, ready: 1 };
    h.panelState = () => makeState([
      makeRow('Resume/CV', { ref: 'r1', kind: 'file', document: 'resume', status: 'confirm' }),
      makeRow('Phone', { ref: 'r2', status: 'missing' }),
      makeRow('Notice period', { ref: 'r3', status: 'unknown' }),
      makeRow('Email address', { ref: 'r4', key: 'email', value: 'ada@example.com', status: 'ready', source: 'Profile: Email' }),
      makeRow('City', { ref: 'r5', status: 'onPage', pageValue: 'Hamburg', source: 'Profile: City' }),
    ]);
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('.side-needs')).not.toBeNull());
    const needs = container.querySelector('.side-needs')!;
    expect(needs.textContent).toContain('Needs you');
    expect(needs.textContent).toContain('3 fields');
    for (const word of ['Resume/CV', 'Phone', 'Notice period']) expect(needs.textContent).toContain(word);
    const folds = [...container.querySelectorAll<HTMLDetailsElement>('details.side-fold')];
    expect(folds).toHaveLength(2);
    expect(folds[0]!.open).toBe(false);
    expect(folds[0]!.querySelector('summary')?.textContent).toBe('Ready1 field');
    expect(folds[0]!.textContent).toContain('Email address');
    expect(folds[1]!.open).toBe(false);
    expect(folds[1]!.querySelector('summary')?.textContent).toBe('Already filled1 field');
    expect(folds[1]!.textContent).toContain('City');
  });

  it('fills with the variant picked near the top of the fields from the main Fill button', async () => {
    h.storage.set('variants', [
      { id: 'v1', name: 'Backend', fileName: 'backend.pdf', type: 'application/pdf', size: 1, createdAt: 1, updatedAt: 1 },
      { id: 'v2', name: 'Frontend', fileName: 'frontend.pdf', type: 'application/pdf', size: 1, createdAt: 2, updatedAt: 2 },
    ]);
    h.panelState = () => makeState([makeRow('Email address', { ref: 'r1', key: 'email', value: 'ada@example.com', status: 'ready' })]);
    await render(createElement(SidePanel));
    await settle(() => expect(button('Fill 2 fields')).toBeDefined());
    const picker = container.querySelector<HTMLSelectElement>('#sidepanel-variant')!;
    expect(picker).not.toBeNull();
    await choose(picker, 'v2');
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([, message]) =>
      (message as { type: string; variantId?: string | null }).type === 'panel-state'
      && (message as { variantId?: string | null }).variantId === 'v2')).toBe(true));
    await click('Fill 2 fields');
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([tabId, message]) =>
      tabId === 1
      && (message as { type: string; variantId?: string | null }).type === 'fill'
      && (message as { variantId?: string | null }).variantId === 'v2')).toBe(true));
    await settle(() => expect(text()).toContain('Filled 1 field.'));
  });

  it('shows Resume fit as a closed section under the fields when there is a posting', async () => {
    h.storage.set('resumeText', 'TypeScript developer');
    h.pageInfo = { job: { ...job, requirements: ['TypeScript', 'Kubernetes'] }, hasForm: false };
    h.panelState = () => makeState([]);
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('details.side-fit')).not.toBeNull());
    const fit = container.querySelector<HTMLDetailsElement>('details.side-fit')!;
    expect(fit.open).toBe(false);
    expect(fit.querySelector('summary')?.textContent).toContain('Resume fit');
    expect(fit.textContent).toContain('Kubernetes');
    expect(fit.textContent).not.toContain('TypeScript');
  });

  it('asks for resume text in the closed fit section and opens the profile', async () => {
    h.pageInfo = { job: { ...job, requirements: ['TypeScript'] }, hasForm: false };
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('details.side-fit')).not.toBeNull());
    expect(container.querySelector('details.side-fit')!.textContent).toContain('Needs your resume text');
    await click('Add text');
    expect(h.createTab).toHaveBeenCalledWith({ url: 'chrome-extension://abc/dashboard.html#profile' });
  });
});

describe('the bottom of the side panel', () => {
  const waiting = (serverVersion?: string) => ({ url: 'https://jobs.example.com', generation: 'g', events: [], total: 0, serverVersion });

  it('names the version and the sync state, and warns once the server runs a newer release', async () => {
    h.pageInfo = { job, hasForm: false };
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('.side-about')?.textContent).toContain('Version 0.9.9'));
    expect(container.querySelector('.side-about .sync-pill')?.textContent).toBe('Off');
    await act(async () => h.write({ waitingNotifications: waiting('v0.9.9') }));
    expect(text()).not.toContain('is out');
    await act(async () => h.write({ waitingNotifications: waiting('v0.9.17') }));
    await settle(() => expect(container.querySelector('.side-about-new')?.textContent).toContain('Version 0.9.17 is out. This is 0.9.9.'));
    await click('How to update');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://github.com/slimabbadi/izipply#install-the-extension' });
  });

  it('compares releases by number and ignores builds that name none', () => {
    expect(newerRelease('v0.10.0', '0.9.17.4')).toBe('0.10.0');
    for (const server of [undefined, 'dev', 'v0.9.17', 'v0.9.9', 'v0.9.18-rc1']) expect(newerRelease(server, '0.9.17.4')).toBeUndefined();
    expect(newerRelease('v0.9.99', '1.0.0')).toBeUndefined();
  });
});

describe('SidePanel on a LinkedIn results page', () => {
  const results = (url = 'https://www.linkedin.com/jobs/search/') => ({
    job: { ...job, company: '', title: '', url, urlKey: url, source: 'LinkedIn' }, hasForm: false, highlighterMismatch: false, highlighterCount: 0,
  });
  const listed = {
    type: 'jobs', results: true, unread: 4,
    jobs: [{ id: '11', title: 'Backend Engineer', company: 'Acme' }, { id: '22', title: 'Data Engineer', company: 'Birch' }],
  };
  const jobsPorts = () => h.ports.filter(({ info }) => info.name === 'izipply-jobs');
  const push = (message: unknown) => act(async () => jobsPorts().at(-1)!.port.push(message));

  beforeEach(() => {
    h.pageInfo = results();
    h.formInfo = undefined;
    h.storage.set('applications', [{
      ...appBase, url: 'https://www.linkedin.com/jobs/view/11/', urlKey: 'www.linkedin.com/jobs/view/11', status: 'rejected', history: [],
    }]);
  });

  it('lists every job with what the owner knows, new ones named, and opens the board', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.syncStatus = { url: 'https://jobs.example.com', enabled: true, pending: 0, pendingIds: [] };
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    expect(h.executeScript).toHaveBeenCalledWith({ target: { tabId: 1, frameIds: [0] }, files: ['/content-scripts/jobs.js'] });
    await push(listed);
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('1 new job'));
    const rows = [...container.querySelectorAll<HTMLElement>('.side-job')];
    expect(rows.map((row) => [row.dataset.tone, row.querySelector('.side-job-label')?.textContent])).toEqual([
      ['rejected', 'Rejected'], ['new', 'New'],
    ]);
    expect([...container.querySelectorAll<HTMLElement>('.side-strip i')].map((bar) => bar.dataset.tone)).toEqual(['rejected', 'new']);
    expect(text()).toContain('Scroll the results to load 4 more.');
    await clickEl(rows[0]!.querySelector('button'));
    await click('Open the job');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/jobs/app-1' });
  });

  it('shows only new or known jobs when asked, and keeps the open one in its place', async () => {
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push({ ...listed, jobs: [...listed.jobs, { id: '33', title: 'Platform Lead', company: 'Acme' }] });
    const filters = () => [...container.querySelectorAll('.side-filter button')].map((el) => [el.textContent, el.getAttribute('aria-pressed')]);
    expect(filters()).toEqual([['All 3', 'true'], ['New 1', 'false'], ['Known 2', 'false']]);
    await click('Known 2');
    expect(titles()).toEqual(['Backend Engineer', 'Platform Lead']);
    await click('New 1');
    expect(titles()).toEqual(['Data Engineer']);

    // Saved, it is no longer new, but it is what the owner is looking at.
    await clickEl(container.querySelector('.side-job-open'));
    await click('Save this job');
    await settle(() => expect(status()).toBe('Saved today'));
    expect(filters()).toEqual([['All 3', 'true'], ['New 0', 'false'], ['Known 3', 'false']]);
    expect(headline()).toBe('Data Engineer');
    expect(container.querySelector('.side-strip [data-open]')?.previousElementSibling?.getAttribute('data-tone')).toBe('rejected');
  });

  const posting = (id: string, title: string, company: string) => ({
    job: { ...job, company, title, url: `https://www.linkedin.com/jobs/view/${id}/`, urlKey: `www.linkedin.com/jobs/view/${id}`, source: 'LinkedIn' },
    hasForm: false,
  });
  const headline = () => container.querySelector('h1')?.textContent;
  const status = () => container.querySelector('.next-status')?.textContent;
  const company = () => container.querySelector('.next-job b')?.textContent;
  const labels = () => [...container.querySelectorAll('.side-job-label')].map((el) => el.textContent);
  const titles = () => [...container.querySelectorAll('.side-job-title')].map((el) => el.textContent);
  const moveTo = (id: string) => act(async () => {
    for (const fn of h.tabUpdated) fn(1, { url: `https://www.linkedin.com/jobs/search/?currentJobId=${id}` });
  });

  it('shows the whole list although LinkedIn has opened the first job by itself', async () => {
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    expect(headline()).toBe('Looking at this page…');
    await push(listed);
    await settle(() => expect(headline()).toBe('1 new job'));
    expect(container.querySelectorAll('.side-job')).toHaveLength(2);
    expect(text()).not.toContain('Resume fit');

    // LinkedIn moving on by itself, as a new search does, doesn't leave the list.
    h.pageInfo = posting('11', 'Backend Engineer', 'Acme');
    await moveTo('11');
    expect(headline()).toBe('1 new job');
  });

  it('shows a job picked in the panel, asks LinkedIn’s page to open it, saves it, and leads back', async () => {
    h.pageInfo = posting('11', 'Backend Engineer', 'Acme');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    await clickEl(container.querySelectorAll<HTMLElement>('.side-job-open')[1]!);
    expect([headline(), company(), status()]).toEqual(['Data Engineer', 'Birch', 'New']);
    // It opens in its own row, and the other rows stay.
    expect(container.querySelectorAll('.side-job')[1]!.querySelector('h1')).not.toBeNull();
    expect(titles()).toEqual(['Backend Engineer']);
    expect(document.activeElement?.className).toContain('next-back');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(jobsPorts()[0]!.port.postMessage).toHaveBeenLastCalledWith({ type: 'open', id: '22' });
    expect(h.createTab).not.toHaveBeenCalled();

    await click('Save this job');
    await settle(() => expect(status()).toBe('Saved today'));
    expect((h.storage.get('applications') as Application[]).at(-1)).toMatchObject({
      title: 'Data Engineer', company: 'Birch', status: 'saved', url: 'https://www.linkedin.com/jobs/view/22/', urlKey: 'linkedin.com/jobs/view/22',
    });
    // Until the page has opened it, it shows another job, so nothing may be recorded through it.
    expect(h.sentToTabs.some(({ message }) => (message as { type: string }).type === 'save-job')).toBe(false);

    // LinkedIn opens it: the panel moves on to the page's own posting.
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await moveTo('22');
    await settle(() => expect(container.querySelector('.next-job')?.textContent).toBe('BirchBerlin'));
    expect(status()).toBe('Saved today');
    expect(button('Open on LinkedIn')).toBeUndefined();

    await click('Back to list');
    expect(labels()).toEqual(['Rejected', 'Saved today']);
    // The keyboard goes on from the row that was open.
    expect(document.activeElement?.textContent).toContain('Data Engineer');
  });

  it('offers the posting’s link only when LinkedIn hasn’t opened the job in time', async () => {
    h.pageInfo = posting('11', 'Backend Engineer', 'Acme');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    h.storage.set('resumeText', 'TypeScript');
    vi.useFakeTimers();
    try {
      await clickEl(container.querySelectorAll<HTMLElement>('.side-job-open')[1]!);
      await act(() => vi.advanceTimersByTimeAsync(2900));
      expect(button('Open on LinkedIn')).toBeUndefined();
      await act(() => vi.advanceTimersByTimeAsync(200));
      await click('Open on LinkedIn');
      expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://www.linkedin.com/jobs/view/22/' });
    } finally {
      vi.useRealTimers();
    }
  });

  describe('lined up with the page', () => {
    let side: 'left' | 'right';
    const places = (light = true, at: [string, number, number][] = [['11', 300, 90], ['22', 390, 120]]) => ({
      type: 'places', height: 800, ratio: 1, clip: [280, 800], light, places: at,
    });
    const lines = () => [...container.querySelectorAll<HTMLElement>('.side-line')];
    const asked = () => jobsPorts().at(-1)!.port.postMessage.mock.calls
      .flatMap(([message]) => (message as { type: string }).type === 'follow' ? [(message as { on: boolean }).on] : []);

    beforeEach(() => {
      vi.stubGlobal('ResizeObserver', class {
        observe() {}
        disconnect() {}
      });
      vi.stubGlobal('innerHeight', 860);
      side = 'left';
      h.sidePanel = { getLayout: async () => ({ side }) };
    });

    it('draws each job’s notes at its card’s height on the page’s ground, and goes back to the list', async () => {
      await render(createElement(SidePanel));
      await settle(() => expect(jobsPorts()).toHaveLength(1));
      await push(listed);
      expect(asked()).toEqual([false]);
      await openMenu();
      await click('Line up with LinkedIn’s list');
      expect(asked()).toEqual([false, true]);
      await push(places());
      // The panel is 60px taller than the page and both end at the same edge.
      expect(lines().map((line) => [line.dataset.tone, line.style.transform, line.style.height])).toEqual([
        ['rejected', 'translateY(360px)', '90px'], ['new', 'translateY(450px)', '120px'],
      ]);
      expect(lines()[0]!.textContent).toBe('Backend Engineer at Acme: RejectedApplied today');
      expect(text()).toContain('1 of 2 new to you');
      expect(text()).not.toContain('Sent today');
      expect(document.documentElement.dataset.beside).toBe('light');
      await push(places(false));
      expect(document.documentElement.dataset.beside).toBe('dark');

      await clickEl(container.querySelectorAll<HTMLElement>('.side-line-open')[1]!);
      expect(headline()).toBe('Data Engineer');
      expect(jobsPorts()[0]!.port.postMessage).toHaveBeenCalledWith({ type: 'open', id: '22' });
      expect(asked().at(-1)).toBe(false);
      await click('Back to list');
      expect(lines()).toHaveLength(2);
      expect(asked().at(-1)).toBe(true);

      await click('Show as list');
      expect(container.querySelectorAll('.side-job')).toHaveLength(2);
      expect(document.documentElement.dataset.beside).toBeUndefined();
      expect(asked().at(-1)).toBe(false);
      expect(h.storage.get('panelLineUp')).toBe(false);
    });

    it('explains how to move a panel on the right, and lines up once it is on the left', async () => {
      side = 'right';
      await render(createElement(SidePanel));
      await settle(() => expect(jobsPorts()).toHaveLength(1));
      await push(listed);
      await openMenu();
      await click('Line up with LinkedIn’s list');
      expect(text()).toContain('set Chrome Panels to Left');
      expect(container.querySelectorAll('.side-job')).toHaveLength(2);
      expect(asked()).not.toContain(true);
      await click('Open Chrome’s settings');
      expect(h.createTab).toHaveBeenLastCalledWith({ url: 'chrome://settings/appearance' });

      side = 'left';
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      await push(places());
      expect(lines()).toHaveLength(2);
    });

    it('asks a reloaded page to follow again', async () => {
      h.storage.set('panelLineUp', true);
      await render(createElement(SidePanel));
      await settle(() => expect(jobsPorts()).toHaveLength(1));
      await push(listed);
      await push(places());
      (jobsPorts()[0]!.port.disconnect as () => void)();
      await act(async () => { for (const fn of h.tabUpdated) fn(1, { status: 'complete' }); });
      await settle(() => expect(jobsPorts()).toHaveLength(2));
      expect(lines()).toHaveLength(0);
      await settle(() => expect(asked().at(-1)).toBe(true));
    });

    it('offers nothing where the browser can’t say which side the panel is on', async () => {
      h.sidePanel = {};
      h.storage.set('panelLineUp', true);
      await render(createElement(SidePanel));
      await settle(() => expect(jobsPorts()).toHaveLength(1));
      await push(listed);
      await openMenu();
      expect(button('Line up with LinkedIn’s list')).toBeUndefined();
      expect(container.querySelectorAll('.side-job')).toHaveLength(2);
    });
  });

  it('names a picked job from the list when LinkedIn’s page doesn’t, and keeps that name when marking it applied', async () => {
    h.pageInfo = posting('22', '', '');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    await push({ type: 'picked', id: '22' });
    expect([headline(), company()]).toEqual(['Data Engineer', 'Birch']);
    expect(button('Open on LinkedIn')).toBeUndefined();
    await click('Mark as applied');
    await settle(() => expect((h.storage.get('applications') as Application[]).at(-1)).toMatchObject({ company: 'Birch', status: 'applied' }));
  });

  it('says what happened with another role at the company on the picked job, and leads to that one', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.syncStatus = { url: 'https://jobs.example.com', enabled: true, pending: 0, pendingIds: [] };
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push({ ...listed, jobs: [{ id: '33', title: 'Platform Lead', company: 'Acme' }] });
    await clickEl(container.querySelector('.side-job-open'));
    expect(headline()).toBe('Platform Lead');
    expect(status()).toBe('Other role rejected · Applied today');
    await settle(() => expect(button('See the other job')).toBeDefined());
    await click('See the other job');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/jobs/app-1' });
  });

  it('never leads with the open posting while the results have no readable jobs, but can show it', async () => {
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push({ type: 'jobs', results: true, jobs: [], unread: 0 });
    expect(headline()).toBe('Pick a job to start');
    await click('Show the open job');
    expect([headline(), company()]).toEqual(['Data Engineer', 'Birch']);
    await click('Back to list');
    await push(listed);
    expect(headline()).toBe('1 new job');
  });

  it('shows the posting on its own page', async () => {
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push({ type: 'jobs', results: false, jobs: [], unread: 0 });
    await settle(() => expect(headline()).toBe('Data Engineer'));
    expect(container.querySelector('.next-back')).toBeNull();
  });

  it('shows the job the owner picks on LinkedIn, and leads back to the list', async () => {
    h.pageInfo = posting('11', 'Backend Engineer', 'Acme');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    await push({ type: 'picked', id: '22' });
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await moveTo('22');
    await settle(() => expect(container.querySelector('.next-job')?.textContent).toBe('BirchBerlin'));
    expect(container.querySelectorAll('.side-job')[1]!.querySelector('h1')?.textContent).toBe('Data Engineer');
    // The page is the same document, so the list keeps its connection.
    expect(jobsPorts()).toHaveLength(1);

    await click('Back to list');
    expect(labels()).toEqual(['Rejected', 'New']);
    const [first] = h.storage.get('applications') as Application[];
    await act(async () => h.write({
      applications: [first!, { ...first!, id: 'app-2', url: 'https://www.linkedin.com/jobs/view/22/', company: 'Birch', title: 'Data Engineer', status: 'saved', createdAt: Date.now() }],
    }));
    await settle(() => expect(labels()).toEqual(['Rejected', 'Saved today']));
  });

  it('reads the posting again when LinkedIn draws it after changing the address', async () => {
    h.pageInfo = posting('11', '', '');
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    await push({ type: 'picked', id: '22' });
    h.pageInfo = posting('22', '', '');
    await moveTo('22');
    // Until LinkedIn has drawn it, the list's own words stand in.
    await settle(() => expect(container.querySelector('.next-job')?.textContent).toBe('Birch'));
    h.pageInfo = posting('22', 'Data Engineer', 'Birch');
    await push({ type: 'posting' });
    await settle(() => expect(container.querySelector('.next-job')?.textContent).toBe('BirchBerlin'));
  });

  it('stops listening when the tab leaves the results page or izipply is paused', async () => {
    await render(createElement(SidePanel));
    await settle(() => expect(jobsPorts()).toHaveLength(1));
    await push(listed);
    await settle(() => expect(container.querySelectorAll('.side-job')).toHaveLength(2));
    h.pageInfo = { job: { ...job, source: '' }, hasForm: false };
    await act(async () => { for (const fn of h.tabUpdated) fn(1, { url: 'https://example.com/', status: 'complete' }); });
    await settle(() => expect(container.querySelector('.side-job')).toBeNull());
    expect(jobsPorts().every(({ port }) => port.disconnect.mock.calls.length > 0)).toBe(true);

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.ports.length = 0;
    h.executeScript.mockClear();
    h.pageInfo = results();
    h.storage.set('settings', { ...DEFAULT_SETTINGS, enabled: false });
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('izipply is paused'));
    expect(jobsPorts()).toHaveLength(0);
    expect(h.executeScript).not.toHaveBeenCalled();
  });

  it('says so when the page can’t be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.executeScript.mockRejectedValue(new Error('no access'));
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('[role="alert"]')?.textContent)
      .toBe('Couldn’t read the jobs on this page. Reload it to try again.'));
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

  it('reveals, copies and edits inline, with the picked variant in the panel state request', async () => {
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
      return defaultTabMessage(tabId, message);
    };
    await render(createElement(SidePanelFields, { tabId: 1, tabRevision: 0, storeRevision: 0 }));
    await settle(() => expect(text()).toContain('Email address'));
    expect(h.tabsSendMessage.mock.calls.some(([, message]) =>
      (message as { type: string; variantId?: string }).type === 'panel-state'
      && (message as { variantId?: string }).variantId === 'v1')).toBe(true);

    const picker = container.querySelector<HTMLSelectElement>('#sidepanel-variant')!;
    await choose(picker, 'v2');
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([, message]) =>
      (message as { type: string; variantId?: string }).type === 'panel-state'
      && (message as { variantId?: string }).variantId === 'v2')).toBe(true));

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

describe('Sent today and name fixes', () => {
  const localToday = (hour: number, minute = 0) => new Date(
    new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), hour, minute,
  ).getTime();

  it('lists today’s applications newest first and opens the job on the server, else the dashboard', async () => {
    const early = { ...appBase, id: 'early', company: 'Early Co', title: 'Developer', appliedAt: localToday(7, 33), updatedAt: 1 };
    const late = { ...appBase, id: 'late', company: 'Late Co', title: 'Engineer', appliedAt: localToday(9, 5), updatedAt: 1 };
    const yesterday = { ...appBase, id: 'old', company: 'Old Co', title: 'Engineer', appliedAt: localToday(9) - 86_400_000, updatedAt: 1 };
    h.storage.set('applications', [early, yesterday, late]);
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.pageInfo = { job: { ...job, source: '' }, hasForm: false };
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('Sent today'));
    const rows = [...container.querySelectorAll('.sent-item')];
    expect(rows.map((row) => row.querySelector('.sent-company')?.textContent)).toEqual(['Late Co', 'Early Co']);
    expect(rows[0]!.textContent).toContain('Engineer');
    expect(rows[0]!.querySelector('.sent-time')?.textContent).toMatch(/09:05|9:05/);
    expect(text()).not.toContain('Old Co');

    await act(async () => {
      (rows[0]!.querySelector('.sent-open') as HTMLButtonElement).click();
    });
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/jobs/late' });

    await act(async () => { await h.write({ syncState: { ...(h.storage.get('syncState') as object), token: undefined, url: '' } }); });
    await act(async () => {
      (container.querySelectorAll('.sent-open')[0] as HTMLButtonElement).click();
    });
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#' });
  });

  it('flags Check name, validates the fix, and saves only company and role so newer edits elsewhere stay', async () => {
    const wrong = {
      ...appBase, id: 'wrong', company: 'Südvolt', title: 'Software Engineer GmbH',
      appliedAt: localToday(9), updatedAt: 1, notes: 'Old note',
    };
    h.storage.set('applications', [wrong]);
    h.pageInfo = { job: { ...job, source: '' }, hasForm: false };
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('.sent-item[data-check]')).not.toBeNull());
    const row = () => container.querySelector('.sent-item')!;
    expect(row().textContent).toContain('Check name');

    await click('Check name');
    expect(row().textContent).toContain('Company');
    const companyInput = () => row().querySelector<HTMLInputElement>('input')!;
    await type(companyInput(), '');
    await click('Save');
    await settle(() => expect(row().querySelector('[role="alert"]')?.textContent).toBe('Enter a company.'));
    expect((h.storage.get('applications') as Application[])[0]!.company).toBe('Südvolt');

    // Another page edits notes and status meanwhile; this fix must not overwrite them.
    await act(async () => {
      await h.write({
        applications: [{ ...wrong, notes: 'Newer note', status: 'interviewing', updatedAt: 500 }],
      });
    });
    await type(companyInput(), 'Südvolt GmbH');
    await click('Save');
    await settle(() => expect(container.querySelector('.sent-item[data-check]')).toBeNull());
    const saved = (h.storage.get('applications') as Application[])[0]!;
    expect(saved).toMatchObject({
      company: 'Südvolt GmbH', title: 'Software Engineer GmbH', notes: 'Newer note', status: 'interviewing',
    });
    expect(row().querySelector('input')).toBeNull();
  });

  it('cancels a name fix and shows a save failure beside the form', async () => {
    const wrong = { ...appBase, id: 'wrong', company: '', title: '', appliedAt: localToday(9), updatedAt: 1 };
    h.storage.set('applications', [wrong]);
    h.pageInfo = { job: { ...job, source: '' }, hasForm: false };
    await render(createElement(SidePanel));
    await settle(() => expect(button('Check name')).toBeDefined());
    await click('Check name');
    await click('Cancel');
    expect(container.querySelector('.sent-item .fix-form')).toBeNull();
    await click('Check name');
    const inputs = container.querySelectorAll<HTMLInputElement>('.sent-item .fix-form input');
    await type(inputs[0]!, 'Acme GmbH');
    await type(inputs[1]!, 'Engineer');
    h.failEdit = true;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await click('Save');
    await settle(() => expect(container.querySelector('.sent-item .fix-error')?.textContent)
      .toBe('Couldn’t save the details. Try again.'));
    expect(logged).toHaveBeenCalled();
  });

  it('opens Fix details and Change status from the next-step view and updates only what it should', async () => {
    const tracked: Application = {
      ...appBase, id: 'job-1', company: 'Acme', title: 'Backend Engineer', notes: 'keep me',
      status: 'applied', appliedAt: localToday(8), updatedAt: 1,
    };
    h.storage.set('applications', [tracked]);
    h.pageInfo = { job, hasForm: false, existing: tracked };
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('Applied today'));

    await click('Fix details');
    const inputs = container.querySelectorAll<HTMLInputElement>('.next-step .fix-form input');
    expect(inputs[0]!.value).toBe('Acme');
    expect(inputs[1]!.value).toBe('Backend Engineer');
    await act(async () => {
      await h.write({ applications: [{ ...tracked, notes: 'newer note', updatedAt: 50 }] });
    });
    await type(inputs[0]!, 'Acme GmbH');
    await click('Save');
    await settle(() => expect(text()).toContain('Details saved.'));
    expect((h.storage.get('applications') as Application[])[0]).toMatchObject({
      company: 'Acme GmbH', title: 'Backend Engineer', notes: 'newer note',
    });

    await click('Change status');
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!;
    expect(select).not.toBeNull();
    await choose(select, 'interviewing');
    await settle(() => expect((h.storage.get('applications') as Application[])[0]!.status).toBe('interviewing'));
    await settle(() => expect(text()).toContain('Interviewing'));
  });
});

describe('Side panel New mail section', () => {
  const events = [
    { id: 'e1', type: 'reply', kind: 'rejected', company: 'Acme', title: 'Developer', jobId: 'job-1', at: Date.now() },
    { id: 'e2', type: 'found', kind: 'offer', company: 'Foundco', title: 'Analyst', at: Date.now() },
    { id: 'e3', type: 'reply', kind: 'interview', company: 'Thirdco', title: 'Engineer', jobId: 'job-3', at: Date.now() },
    { id: 'e4', type: 'reply', kind: 'received', company: 'Fourthco', title: 'Lead', at: Date.now() },
  ];

  it('shows the newest three waiting events with kind chips and “and N more”', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.storage.set('waitingNotifications', { url: 'https://jobs.example.com', generation: 'g', events, total: 5 });
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('.side-new')).not.toBeNull());
    const rows = [...container.querySelectorAll<HTMLButtonElement>('.side-new-row')];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Acme');
    expect(rows[0]!.textContent).toContain('Developer');
    expect(rows[0]!.querySelector('.status.s-rejected')?.textContent).toBe('Rejection');
    expect(rows[0]!.textContent).toContain('Today');
    expect(rows[1]!.querySelector('.status.s-offer')?.textContent).toBe('Job offer');
    expect(rows[2]!.querySelector('.status.s-interviewing')?.textContent).toBe('Interview invitation');
    expect(container.querySelector('.side-new-more')?.textContent).toBe('and 2 more');
    await act(async () => rows[0]!.click());
    expect(h.createTab).toHaveBeenCalledWith({ url: 'https://jobs.example.com/jobs/job-1' });
    await act(async () => rows[1]!.click());
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/' });
  });

  it('names a reply with no known job Unknown company without repeating its kind', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.storage.set('waitingNotifications', {
      url: 'https://jobs.example.com', generation: 'g', total: 1,
      events: [{ id: 'no-job', type: 'reply', kind: 'unsorted', at: Date.now() }],
    });
    await render(createElement(SidePanel));
    await settle(() => expect(container.querySelector('.side-new-row')).not.toBeNull());
    const row = container.querySelector('.side-new-row')!;
    expect(row.querySelector('.side-new-company')?.textContent).toBe('Unknown company');
    expect(row.querySelector('.status.s-saved')?.textContent).toBe('New email');
  });
});

describe('Popup header and menu', () => {
  it('opens the side panel straight from the header click and closes the popup only after it resolves', async () => {
    let release: () => void = () => {};
    const open = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    h.sidePanel = { open };
    await render(createElement(Popup));
    await settle(() => expect(byLabel('Open in side panel')).toBeDefined());
    await settle(() => expect(h.tabsSendMessage).toHaveBeenCalled());

    await clickEl(byLabel('Open in side panel'));
    expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 7 });
    expect(window.close).not.toHaveBeenCalled();
    await act(async () => { release(); await Promise.resolve(); });
    await settle(() => expect(window.close).toHaveBeenCalledTimes(1));
  });

  it('stays open and reports an error when the side panel cannot open', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.sidePanel = { open: vi.fn(async () => { throw new Error('no gesture'); }) };
    await render(createElement(Popup));
    await settle(() => expect(byLabel('Open in side panel')).toBeDefined());
    await clickEl(byLabel('Open in side panel'));
    await settle(() => expect(text()).toContain('Couldn’t open the side panel. Try again.'));
    expect(window.close).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
  });

  it('hides the side panel button without the API and never shows it in the side panel view', async () => {
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('2 of 2 fields covered'));
    expect(byLabel('Open in side panel')).toBeNull();
    expect(byLabel('Menu')).not.toBeNull();

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    await render(createElement(SidePanel));
    await settle(() => expect(text()).toContain('2 of 2 fields covered'));
    expect(byLabel('Open in side panel')).toBeNull();
    expect(byLabel('Menu')).not.toBeNull();
  });

  it('opens an accessible menu with switches, arrows, Escape, outside click and focus return', async () => {
    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    await render(createElement(Popup));
    await settle(() => expect(byLabel('Menu')).not.toBeNull());
    const trigger = byLabel('Menu')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await clickEl(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = container.querySelector<HTMLElement>('#next-menu')!;
    expect(menu).not.toBeNull();
    await settle(() => expect(document.activeElement).toBe(menu.querySelector('input[role="switch"]')));
    const items = () => [...menu.querySelectorAll<HTMLElement>('button, input')]
      .filter((el) => !el.hasAttribute('disabled'));
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(items()[1]);
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('#next-menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await clickEl(trigger);
    expect(container.querySelector('#next-menu')).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(container.querySelector('#next-menu')).toBeNull();
  });

  it('keeps an explicit highlighter off and turns it back on from the menu', async () => {
    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    h.storage.set('tool:linkedin-highlighter', false);
    await render(createElement(Popup));
    await settle(() => expect(byLabel('Menu')).not.toBeNull());
    await openMenu();
    const toggle = () => container.querySelector<HTMLInputElement>('#next-menu input[aria-label="LinkedIn highlighter"]')!;
    await settle(() => expect(toggle().checked).toBe(false));
    await act(async () => { toggle().click(); });
    await settle(() => expect(h.storage.get('tool:linkedin-highlighter')).toBe(true));
    await settle(() => expect(toggle().checked).toBe(true));
  });

  it('keeps the switches, sync state, goal line and links in the menu', async () => {
    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    const now = new Date();
    const dayAt = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12).getTime();
    h.storage.set('applications', [
      { ...appBase, id: 's1', status: 'applied', appliedAt: dayAt(1) },
      { ...appBase, id: 's2', status: 'interviewing', appliedAt: dayAt(2) },
    ]);
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    await render(createElement(Popup));
    await settle(() => expect(byLabel('Menu')).not.toBeNull());
    await openMenu();
    const menu = () => container.querySelector<HTMLElement>('#next-menu')!;
    const highlighter = menu().querySelector<HTMLInputElement>('input[aria-label="LinkedIn highlighter"]')!;
    await settle(() => expect(highlighter.disabled).toBe(false));
    expect(highlighter.checked).toBe(false);
    await act(async () => { highlighter.click(); });
    await settle(() => expect(h.storage.get('tool:linkedin-highlighter')).toBe(true));
    const enabled = menu().querySelector<HTMLInputElement>('input[aria-label="Fill and track on all sites"]')!;
    expect(enabled.checked).toBe(true);
    await act(async () => { enabled.click(); });
    await settle(() => expect((h.storage.get('settings') as { enabled: boolean }).enabled).toBe(false));
    expect(menu().querySelector('.sync-pill')?.textContent).toBe('Connected');
    expect(menu().textContent).toContain('2 days, send one today to keep it');
    expect(menu().textContent).toContain('of 5 sent today');
    const toolbar = menu().querySelector<HTMLInputElement>('input[aria-label="Open the side panel from the toolbar"]')!;
    expect(toolbar.checked).toBe(true);
    await act(async () => { toolbar.click(); });
    await settle(() => expect(h.storage.get('settings')).toMatchObject({ toolbarOpens: 'popup' }));
    await settle(() => expect(toolbar.disabled).toBe(false));
    await click('Open jobs board');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/board' });
    await openMenu();
    await click('Edit profile');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#profile' });
    await openMenu();
    await click('What’s new');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://github.com/slimabbadi/izipply/releases' });
    await click('Report a problem');
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://github.com/slimabbadi/izipply/issues' });
  });

  it('shows Save for later and Mark as applied in the menu when they apply but are not shown', async () => {
    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('2 of 2 fields covered'));
    await openMenu();
    const menu = container.querySelector<HTMLElement>('#next-menu')!;
    const menuLabels = () => [...menu.querySelectorAll('button')].map((el) => el.textContent);
    expect(menuLabels()).toContain('Save for later');
    expect(menuLabels()).not.toContain('Mark as applied');
    await click('Save for later');
    await settle(() => expect(h.tabsSendMessage.mock.calls.some(([tabId, message]) =>
      tabId === 1 && (message as { type: string }).type === 'save-job')).toBe(true));
    await settle(() => expect(text()).toContain('Saved for later.'));
  });

  it('shows one line outside the menu only for a sync problem or highlighter mismatch', async () => {
    h.storage.set('tool:linkedin-highlighter', true);
    h.storage.set('syncState', {
      url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [], error: 'Couldn’t reach the server. Check the address and your connection.',
    });
    h.pageInfo = {
      job: { ...job, url: 'https://www.linkedin.com/jobs/search/', source: 'LinkedIn' },
      hasForm: false, highlighterMismatch: true, highlighterCount: 0,
    };
    h.formInfo = undefined;
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.next-alert-row .sync-pill')).not.toBeNull());
    expect(container.querySelector('.next-alert-row .sync-pill')?.textContent).toBe('Can’t reach server');
    await settle(() => expect(container.querySelector('.next-alert')?.textContent)
      .toBe('Highlighter can’t find jobs on this page. LinkedIn may have changed its layout.'));
    expect(container.querySelector('.next-step')?.getAttribute('data-state')).toBe('results');
    await openMenu();
    await act(async () => { container.querySelector('.next-alert-row .sync-pill')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#settings' });
  });
});

describe('Settings toolbar setting', () => {
  it('is hidden when the browser cannot configure the toolbar and saves sidepanel or popup locally', async () => {
    h.sidePanel = undefined;
    await render(createElement(SettingsPage, { data: settingsData() }));
    await settle(() => expect(text()).toContain('Filling forms'));
    expect(text()).not.toContain('Open the side panel from the toolbar');

    h.sidePanel = { open: vi.fn(async () => {}) };
    await rerender(createElement(SettingsPage, { data: settingsData() }));
    expect(text()).not.toContain('Open the side panel from the toolbar');

    h.sidePanel = { open: vi.fn(async () => {}), setPanelBehavior: vi.fn(async () => {}) };
    await rerender(createElement(SettingsPage, { data: settingsData({ toolbarOpens: 'sidepanel' }) }));
    await settle(() => expect(text()).toContain('Open the side panel from the toolbar'));
    const toggle = () => [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Open the side panel from the toolbar'))!
      .querySelector('input')!;
    expect(toggle().checked).toBe(true);
    await act(async () => { toggle().click(); });
    await settle(() => expect(h.sentToBackground).toContainEqual({
      type: 'update-settings', patch: { toolbarOpens: 'popup' },
    }));
    await rerender(createElement(SettingsPage, { data: settingsData({ toolbarOpens: 'popup' }) }));
    await settle(() => expect(toggle().checked).toBe(false));
    await act(async () => { toggle().click(); });
    await settle(() => expect(h.sentToBackground).toContainEqual({
      type: 'update-settings', patch: { toolbarOpens: 'sidepanel' },
    }));
  });
});
