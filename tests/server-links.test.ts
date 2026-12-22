import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Application } from '../src/lib/types';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { SyncStatus } from '../src/lib/sync-client';
import { OPEN_BOARD_IN_IZIPPLY, OPEN_IN_IZIPPLY } from '../src/lib/vocab';

// No test renders the popup, the dashboard or the background yet, and sync.test.ts mocks a storage-only browser.
// These need tabs and a DOM, so they live apart.
const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  create: vi.fn(async () => undefined), // the real tabs.create returns a promise, and the UI handles its rejection
  onMessage: undefined as undefined | ((msg: unknown, sender: unknown) => unknown),
  onCommand: undefined as undefined | ((command: string) => void),
  page: undefined as unknown,
}));
vi.mock('wxt/utils/define-background', () => ({ defineBackground: (main: () => void) => ({ main }) }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => Object.fromEntries((Array.isArray(key) ? key : [key]).map((k) => [k, structuredClone(h.storage.get(k))])),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
        },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    tabs: { create: h.create, query: async () => [{ id: 1 }], sendMessage: async () => h.page },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn: typeof h.onMessage) => { h.onMessage = fn; } },
    },
    alarms: { create: async () => {}, get: async () => undefined, onAlarm: { addListener: () => {} } },
    commands: { onCommand: { addListener: (fn: typeof h.onCommand) => { h.onCommand = fn; } } },
  },
}));

const server = 'https://jobs.example.com';
const token = 'x'.repeat(43);
const app: Application = {
  id: 'job-1', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: 'Greenhouse',
  status: 'saved', createdAt: 1, updatedAt: 1, notes: '', history: [],
};
const status = (patch: Partial<SyncStatus> = {}): SyncStatus =>
  ({ url: server, enabled: true, pending: 0, pendingIds: [], ...patch });

function syncOn(queue: unknown[] = []) {
  h.storage.set('syncState', { url: server, token, generation: 'g', cursor: 0, queue });
}

let root: Root | undefined;
let container: HTMLElement;
async function render(element: ReturnType<typeof createElement>) {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root?.render(element));
  await act(async () => {});
}
const button = (label: string) =>
  [...container.querySelectorAll('button')].find((el) => el.textContent === label);
const click = (label: string) => act(async () => button(label)?.click());
/** Retries `check`, letting React apply updates between tries: inside one `act` they would be held back. */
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

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.storage.clear();
  h.storage.set('consent', true);
  h.create.mockReset();
  h.onMessage = undefined;
  h.page = { job: { company: 'Acme', title: 'Developer', source: 'Greenhouse' }, hasForm: false, existing: app };
  h.storage.set('applications', [app]);
  h.storage.set('settings', { ...DEFAULT_SETTINGS, enabled: true });
  vi.spyOn(window, 'close').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.restoreAllMocks();
});

const openMenu = () => act(async () => {
  container.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!.click();
});

it('popup, sync on: opens the board and the saved job on the server', async () => {
  syncOn();
  const { Popup } = await import('../src/entrypoints/popup/Popup');
  await render(createElement(Popup));
  await settle(() => expect(button('Open the job')).toBeDefined());
  await click('Open the job');
  expect(h.create).toHaveBeenLastCalledWith({ url: `${server}/jobs/job-1` });
  await openMenu();
  expect(button('Open dashboard')).toBeUndefined();
  await click('Open jobs board');
  expect(h.create).toHaveBeenLastCalledWith({ url: `${server}/board` });
});

it('popup, sync on: no job link while the job still has a change waiting, but the board link stays', async () => {
  syncOn([{ kind: 'status', id: 'job-1', status: 'applied', updatedAt: 2 }]);
  const { Popup } = await import('../src/entrypoints/popup/Popup');
  await render(createElement(Popup));
  await settle(() => expect(button('Open the job')).toBeDefined());
  await click('Open the job');
  expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#' });
  await openMenu();
  expect(button('Open jobs board')).toBeDefined();
});

it('popup, sync off: keeps the extension dashboard and shows no server links', async () => {
  const { Popup } = await import('../src/entrypoints/popup/Popup');
  await render(createElement(Popup));
  await openMenu();
  expect(button('Open jobs board')).toBeUndefined();
  await click('Open dashboard');
  expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#' });
});

it('popup, sync paused: keeps the extension dashboard', async () => {
  h.storage.set('syncState', { url: server, generation: 'g', cursor: 0, queue: [] });
  const { Popup } = await import('../src/entrypoints/popup/Popup');
  await render(createElement(Popup));
  await openMenu();
  expect(button('Open jobs board')).toBeUndefined();
  expect(button('Open dashboard')).toBeDefined();
});

async function applications(sync?: SyncStatus) {
  const { Applications } = await import('../src/entrypoints/dashboard/Applications');
  const data = {
    profile: {}, experience: [], education: [], resume: null, coverLetter: null, resumeText: '',
    variants: [], variantLinks: {}, answers: [], applications: [app], settings: DEFAULT_SETTINGS,
  };
  return createElement(Applications, { data, sync });
}

const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);

async function renderApplications(sync: SyncStatus | undefined, ready: () => void) {
  await render(await applications(sync));
  await settle(ready);
  return container.innerHTML;
}

it('applications, sync on and reachable: a compact list with a link to each job and to the board', async () => {
  const html = await renderApplications(status(), () => expect(container.querySelector('.compact-jobs')).not.toBeNull());
  expect(html).toContain('class="compact-jobs"');
  expect(html).toContain('Acme');
  expect(html).toContain('Developer');
  expect(html).toContain('To send');
  expect(hrefs(html)).toEqual([`${server}/board`, `${server}/jobs/job-1`]);
  expect(html).toContain(OPEN_BOARD_IN_IZIPPLY);
  expect(html).toContain(`${OPEN_IN_IZIPPLY}<span class="sr-only"> for Acme</span>`);
  // The full local board and its folded copy are gone.
  expect(html).not.toContain('class="board"');
  expect(html).not.toContain('<details');
  expect(html).not.toContain('Search jobs');
});

it('applications, sync on and reachable: a job with a change waiting has no link yet, the board link stays', async () => {
  const html = await renderApplications(status({ pending: 1, pendingIds: ['job-1'] }), () => expect(container.querySelector('.compact-jobs')).not.toBeNull());
  expect(hrefs(html)).toEqual([`${server}/board`]);
  expect(html).toContain('Waiting to sync');
});

it('applications, sync on and server unreachable: keeps the full local board with a note', async () => {
  const unreachable = status({ error: 'Couldn’t reach the server. Check the address and your connection.' });
  const html = await renderApplications(unreachable, () => expect(container.querySelector('.board')).not.toBeNull());
  expect(html).toContain('class="board"');
  expect(html).toContain('Couldn’t reach your server, so this is the copy saved in this browser.');
  expect(html).not.toContain('compact-jobs');
  expect(html).not.toContain(OPEN_IN_IZIPPLY);
  expect(html).not.toContain(OPEN_BOARD_IN_IZIPPLY);
});

it('applications, sync on with another error: the server is reachable, so the list stays compact', async () => {
  const html = await renderApplications(status({ error: 'The server rejected this token. Create a new device token and update sync.' }), () => expect(container.querySelector('.compact-jobs')).not.toBeNull());
  expect(html).toContain('compact-jobs');
  expect(html).not.toContain('copy saved in this browser');
});

it('applications, sync off: the full local board and no server links', async () => {
  for (const sync of [undefined, status({ enabled: false, error: 'Couldn’t reach the server. Check the address and your connection.' })]) {
    const html = await renderApplications(sync, () => expect(container.querySelector('.board')).not.toBeNull());
    expect(html).toContain('class="board"');
    expect(html).not.toContain('compact-jobs');
    expect(html).not.toContain('izipply server');
    expect(html).not.toContain('in izipply');
    expect(hrefs(html)).not.toContain(`${server}/board`);
    expect(html).toContain('class="btn primary"');
    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
  }
});

async function openFromBackground(msg: unknown) {
  const background = (await import('../src/entrypoints/background')).default as unknown as { main: () => void };
  background.main();
  await h.onMessage?.(msg, {});
  await act(async () => {});
}

it('background: Dashboard actions open the board with sync on, but the profile stays in the extension', async () => {
  syncOn();
  await openFromBackground({ type: 'open-dashboard' });
  expect(h.create).toHaveBeenLastCalledWith({ url: `${server}/board` });
  await openFromBackground({ type: 'open-dashboard', tab: 'profile' });
  expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#profile' });
});

it('background: the open-dashboard shortcut opens the extension dashboard', async () => {
  const background = (await import('../src/entrypoints/background')).default as unknown as { main: () => void };
  background.main();
  syncOn();
  h.onCommand?.('open-dashboard');
  await vi.waitFor(() => expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#applications' }));
});

it('background: Dashboard actions open the extension dashboard with sync off', async () => {
  await openFromBackground({ type: 'open-dashboard' });
  expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#' });
});

const pill = () => container.querySelector<HTMLElement>('.next-menu .sync-pill');

it('popup menu: the pill follows the sync state, and a click opens the sync settings', async () => {
  const { Popup } = await import('../src/entrypoints/popup/Popup');
  const show = async () => {
    await act(async () => root?.unmount());
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('button[aria-label="Menu"]')).toBeDefined());
    await openMenu();
  };
  await show();
  expect(pill()?.textContent).toBe('Off');
  expect(pill()?.dataset.state).toBe('off');

  syncOn();
  await show();
  expect(pill()?.textContent).toBe('Connected');

  syncOn([{ kind: 'status', id: 'job-1', status: 'applied', updatedAt: 2 }]);
  await show();
  expect(pill()?.textContent).toBe('1 waiting');

  await act(async () => pill()?.click());
  expect(h.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://abc/dashboard.html#settings' });
});
