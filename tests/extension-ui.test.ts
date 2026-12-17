import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, FormInfo, JobInfo } from '../src/lib/types';
import { DEFAULT_SETTINGS } from '../src/lib/types';

// The popup, the drawer and the profile page over the real store and background write queue. server-links.test.ts
// answers every tab message with one object and only follows links, so these live apart.
const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  listeners: new Set<(changes: Record<string, unknown>, area: string) => void>(),
  /** Replies of the page's content script, by message type */
  page: {} as Record<string, unknown>,
  /** Makes the content script look unreachable, as on a browser page. */
  failPage: false,
  background: {} as Record<string, (message: Record<string, unknown>) => Promise<unknown>>,
  createTab: vi.fn(async (_details?: unknown) => undefined),
  setBadge: vi.fn(async (_details: { text: string }) => undefined),
  permission: true,
  requestPermission: vi.fn(async () => true),
  permissionListeners: new Set<() => void>(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => Object.fromEntries((Array.isArray(key) ? key : [key]).map((k) => [k, structuredClone(h.storage.get(k))])),
        set: async (items: Record<string, unknown>) => {
          const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
          for (const [key, value] of Object.entries(items)) {
            changes[key] = { oldValue: structuredClone(h.storage.get(key)), newValue: structuredClone(value) };
            h.storage.set(key, structuredClone(value));
          }
          for (const listener of h.listeners) listener(changes, 'local');
        },
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) h.storage.delete(key);
        },
      },
      onChanged: {
        addListener: (fn: never) => h.listeners.add(fn),
        removeListener: (fn: never) => h.listeners.delete(fn),
      },
    },
    tabs: {
      create: h.createTab,
      query: async () => [{ id: 1 }],
      sendMessage: async (_tab: number, message: { type: string }) => {
        if (h.failPage) throw new Error('Receiving end does not exist');
        return h.page[message.type];
      },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      sendMessage: async (message: Record<string, unknown>) => h.background[String(message.type)]!(structuredClone(message)),
    },
    alarms: { create: async () => {}, get: async () => undefined, clear: async () => true },
    action: { setBadgeText: h.setBadge },
    permissions: {
      contains: async () => h.permission,
      request: async () => h.requestPermission(),
      onAdded: { addListener: (fn: () => void) => h.permissionListeners.add(fn), removeListener: (fn: () => void) => h.permissionListeners.delete(fn) },
      onRemoved: { addListener: (fn: () => void) => h.permissionListeners.add(fn), removeListener: (fn: () => void) => h.permissionListeners.delete(fn) },
    },
  },
}));

import { correctVariantLink, editLocalAnswer, editLocalVariant, replyToApplicationEdit, updateLocalSettings } from '../src/lib/sync-client';
import type { AnswerEdit, ApplicationEdit, VariantEdit } from '../src/lib/store';
import { startOfDay } from '../src/lib/dates';
import { useStore } from '../src/ui/useStore';
import { Popup } from '../src/entrypoints/popup/Popup';
import { AppDrawer } from '../src/entrypoints/dashboard/AppDrawer';
import { Applications, DrawerLoading } from '../src/entrypoints/dashboard/Applications';
import { AnswersPage } from '../src/entrypoints/dashboard/AnswersPage';
import { SettingsPage } from '../src/entrypoints/dashboard/SettingsPage';
import { ToolsPage } from '../src/entrypoints/dashboard/ToolsPage';
import { STAGES } from '../src/lib/stages';
import { NAV_GROUP_DAILY, NAV_GROUP_TOOLS, OPEN_BOARD_IN_IZIPPLY, OPEN_IN_IZIPPLY } from '../src/lib/vocab';
import type { SyncStatus } from '../src/lib/sync-status';
import { ProfilePage } from '../src/entrypoints/dashboard/ProfilePage';
import { App, PageLoading } from '../src/entrypoints/dashboard/App';
import { ONBOARDING_DISMISSED_KEY, onboardingProgress } from '../src/lib/onboarding';

h.background['edit-application'] = (message) => replyToApplicationEdit(message.edit as ApplicationEdit);
h.background['edit-answer'] = (message) => editLocalAnswer(message.edit as AnswerEdit);
h.background['edit-variant'] = (message) => editLocalVariant(message.edit as VariantEdit);
h.background['link-variant'] = (message) => correctVariantLink(message.applicationId as string, message.variantId as string);
h.background['update-settings'] = (message) => updateLocalSettings(message.patch as object);
h.background['sync-open'] = async () => undefined;
h.background['sync-status'] = async () => ({ url: '', enabled: false, pending: 0, pendingIds: [] });

const job: JobInfo = {
  company: 'Acme', title: 'Backend Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
  urlKey: 'jobs.acme.test/1', source: 'Greenhouse',
  companyMeta: { workMode: 'Remote', employmentType: 'Full-time', salary: '€70k' },
  requirements: ['TypeScript', 'Kubernetes'],
};
const app: Application = {
  id: 'job-1', company: 'Acme', title: 'Backend Engineer', location: 'Berlin', url: '', urlKey: 'jobs.acme.test/1',
  source: 'Greenhouse', status: 'saved', createdAt: 1, updatedAt: 1, notes: '', history: [{ status: 'saved', at: 1 }],
};
const stored = () => (h.storage.get('applications') as Application[])[0]!;

let root: Root | undefined;
let container: HTMLElement;
async function render(element: ReturnType<typeof createElement>) {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root?.render(element));
  await act(async () => {});
}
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
const text = () => container.textContent ?? '';
const button = (label: string) => [...container.querySelectorAll('button')].find((el) => el.textContent === label);
const click = (label: string) => act(async () => {
  const el = button(label);
  if (!el) throw new Error(`no button "${label}"`);
  el.click();
});
/** The control inside the label with this caption, or named by aria-label. */
function control<T extends Element = HTMLInputElement>(name: string): T {
  const labelled = [...container.querySelectorAll('label')].find((label) => label.querySelector('span')?.textContent === name);
  const el = labelled?.querySelector('input, textarea, select') ?? container.querySelector(`[aria-label="${name}"]`);
  if (!el) throw new Error(`no control "${name}"`);
  return el as unknown as T;
}
/** Set a value the way a person would, so React sees it. */
const enter = (el: Element, value: string) => act(async () => {
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.storage.clear();
  h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: false });
  h.page = { 'page-info': { job, hasForm: true }, 'form-info': { fields: 8, ready: 5 } satisfies FormInfo };
  h.failPage = false;
  h.setBadge.mockClear();
  h.createTab.mockClear();
  h.permission = true;
  h.requestPermission.mockReset().mockResolvedValue(true);
  h.permissionListeners.clear();
  vi.spyOn(window, 'close').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  h.listeners.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('popup', () => {
  it('shows the terms, the form readiness and the resume fit with its missing keywords', async () => {
    h.storage.set('resumeText', 'Five years of TypeScript');
    h.storage.set('resume', { name: 'cv.pdf', type: 'application/pdf', size: 1, dataUrl: 'data:application/pdf;base64,' });
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('5 of 8 fields ready to fill'));
    await settle(() => expect(container.querySelector('.popup-fit')).not.toBeNull());
    expect(Array.from(container.querySelectorAll('.popup-chips li'), (li) => li.textContent)).toEqual(['Remote', 'Full-time', '€70k']);
    expect(text()).toContain('cv.pdf');
    expect(text()).not.toContain('Kubernetes');
    expect(container.querySelector('.popup-streak')).toBeNull();
    const fit = container.querySelector<HTMLButtonElement>('.popup-fit')!;
    expect(fit.textContent).toMatch(/\d+ matched, \d+ missing/);
    await act(async () => fit.click());
    const missing = container.querySelector('[aria-label="Missing keywords"]')?.textContent;
    expect(missing).toContain('Kubernetes');
    expect(missing).not.toContain('TypeScript');
  });

  it('asks for resume text instead of scoring without it', async () => {
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Needs your resume text'));
    expect(container.querySelector('.popup-fit')).toBeNull();
    expect(text()).toContain('Not added');
  });

  it('gives no fit row for a page without requirements, and says when no frame has a form', async () => {
    h.storage.set('resumeText', 'TypeScript');
    h.page = { 'page-info': { job: { ...job, requirements: undefined }, hasForm: false } };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('No application form found'));
    expect(text()).not.toContain('ATS fit');
  });

  it('changes a tracked job’s status from the popup', async () => {
    h.storage.set('applications', [app]);
    h.page['page-info'] = { job, hasForm: true, existing: app };
    await render(createElement(Popup));
    await settle(() => expect(control('Status')).toBeDefined());
    await enter(control<HTMLSelectElement>('Status'), 'applied');
    await settle(() => expect(stored().status).toBe('applied'));
    expect(stored().appliedAt).toBeGreaterThan(1);
    expect(button('Save for later')?.disabled).toBe(true);
  });

  it('shows progress towards the daily goal', async () => {
    h.storage.set('applications', [{ ...app, status: 'applied', appliedAt: Date.now() }]);
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext')).toBe('1 of 5'));
  });

  it('shows the streak in the header next to the daily goal and says when today has none yet', async () => {
    const now = new Date();
    const dayAt = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12).getTime();
    h.storage.set('applications', [
      { ...app, id: 'streak-yesterday', status: 'applied', appliedAt: dayAt(1) },
      { ...app, id: 'streak-before', status: 'interviewing', appliedAt: dayAt(2) },
    ]);
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-streak')?.textContent).toBe('2 days, send one today to keep it'));
    expect(container.querySelector('.popup-streak .icon')).not.toBeNull();
  });

  it('shows the daily goal once per local day and respects a dismissal', async () => {
    h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: true });
    h.storage.set('applications', [{ ...app, status: 'applied', appliedAt: Date.now() }]);
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-goal')).not.toBeNull());
    expect(container.querySelector('.popup-goal')?.textContent).toContain('1 of 5 today.');
    await click('Dismiss');
    expect(container.querySelector('.popup-goal')).toBeNull();
    await settle(() => expect((h.storage.get('settings') as { lastGoalSeen?: number }).lastGoalSeen).toBe(startOfDay()));

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Fill this form'));
    expect(container.querySelector('.popup-goal')).toBeNull();
  });

  it('says the posting text was saved from the posting', async () => {
    h.storage.set('applications', [{ ...app, postingText: 'Build reliable APIs.' }]);
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Posting text saved from the posting.'));
  });

  it('shows the LinkedIn highlighter on by default, keeps an explicit off, and flips the stored tool setting', async () => {
    const toggle = () => container.querySelector<HTMLInputElement>('input[role="switch"][aria-label="LinkedIn job highlighter"]')!;
    await render(createElement(Popup));
    await settle(() => expect(toggle().checked).toBe(true));
    expect(text()).toContain('Highlighter');
    expect(text()).toContain('On');
    await act(async () => { toggle().click(); });
    await settle(() => expect(h.storage.get('tool:linkedin-highlighter')).toBe(false));
    await settle(() => expect(toggle().checked).toBe(false));
    expect(text()).toContain('Off');
    await act(async () => { toggle().click(); });
    await settle(() => expect(h.storage.get('tool:linkedin-highlighter')).toBe(true));
    await settle(() => expect(toggle().checked).toBe(true));

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.storage.set('tool:linkedin-highlighter', false);
    await render(createElement(Popup));
    await settle(() => expect(toggle().checked).toBe(false));
    expect(text()).toContain('Off');
  });

  it('shows a full-width mismatch alert under the header and no job block on a LinkedIn search list', async () => {
    h.page = {
      'page-info': {
        job: { ...job, url: 'https://www.linkedin.com/jobs/search/', source: 'LinkedIn' },
        hasForm: false,
        highlighterMismatch: true,
        highlighterCount: 0,
      },
      'form-info': { fields: 0, ready: 0 },
    };
    await render(createElement(Popup));
    const alert = () => container.querySelector('.popup-alert');
    await settle(() => expect(alert()?.textContent).toBe("Highlighter can't find jobs on this page. LinkedIn may have changed its layout."));
    expect(alert()?.getAttribute('role')).toBe('status');
    expect(alert()?.previousElementSibling?.classList.contains('popup-head')).toBe(true);
    expect(container.querySelector('.popup-highlighter-state')?.textContent).toBe('On');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="LinkedIn job highlighter"]')?.checked).toBe(true);
    expect(container.querySelector('.popup-job')).toBeNull();
    expect(text()).not.toContain('Not tracked yet');
    expect(text()).not.toContain('jobs highlighted');
  });

  it('shows the highlighted job count on a LinkedIn search list instead of a job block', async () => {
    h.page = {
      'page-info': {
        job: { ...job, url: 'https://www.linkedin.com/jobs/search/', source: 'LinkedIn' },
        hasForm: false,
        highlighterMismatch: false,
        highlighterCount: 3,
      },
      'form-info': { fields: 0, ready: 0 },
    };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Job search list: 3 jobs highlighted'));
    expect(container.querySelector('.popup-alert')).toBeNull();
    expect(container.querySelector('.popup-job')).toBeNull();
    expect(text()).not.toContain('Not tracked yet');
  });

  it('says what izipply sees on the page and shows eyes on a non-job page', async () => {
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Job posting'));
    expect(text()).toContain('Application form, 8 fields');
    expect(container.querySelector('.popup-eyes')).toBeNull();

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.page = {
      'page-info': {
        job: {
          ...job, company: 'LinkedIn', title: 'Notifications', location: '',
          url: 'https://www.linkedin.com/notifications/', urlKey: 'linkedin.com/notifications', source: 'LinkedIn',
          companyMeta: {}, requirements: undefined, tasks: undefined,
        },
        hasForm: false,
      },
    };
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-eyes')).not.toBeNull());
    const eyes = container.querySelector('.popup-eyes')!;
    expect(eyes.querySelector('.popup-eyes-pair')?.getAttribute('aria-hidden')).toBe('true');
    expect(eyes.textContent).toContain('No job here');
    expect(text()).not.toContain('Not tracked yet');
    expect(button('Open field panel')?.disabled).toBe(false);
    const fill = container.querySelector<HTMLButtonElement>('.popup-actions .btn.primary')!;
    const mark = button('Mark as applied')!;
    const save = button('Save for later')!;
    for (const [label, el] of [['Fill this form', fill], ['Mark as applied', mark], ['Save for later', save]] as const) {
      expect(el.disabled, label).toBe(true);
      const id = el.getAttribute('aria-describedby');
      expect(id, label).toBeTruthy();
      expect(document.getElementById(id!)?.textContent?.length, label).toBeGreaterThan(0);
    }
  });

  it('shows eyes on a non-LinkedIn page that only has site metadata', async () => {
    h.page = {
      'page-info': {
        job: {
          ...job, company: 'Example', title: 'Example Domain', location: '', url: 'https://example.com/',
          urlKey: 'example.com', source: 'example.com', companyMeta: { description: 'Illustrative examples' },
          requirements: undefined, tasks: undefined,
        },
        hasForm: false,
      },
    };
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-eyes')).not.toBeNull());
    expect(text()).toContain('No job here');
  });

  it('shows a job search list without eyes and disables the posting actions', async () => {
    h.page = {
      'page-info': {
        job: { ...job, url: 'https://www.linkedin.com/jobs/search/', source: 'LinkedIn' },
        hasForm: false,
      },
    };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Job search list'));
    expect(container.querySelector('.popup-eyes')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.popup-actions .btn.primary')?.disabled).toBe(true);
    expect(button('Mark as applied')?.disabled).toBe(true);
    expect(button('Save for later')?.disabled).toBe(true);
    expect(button('Open field panel')?.disabled).toBe(false);
  });

  it('shows no eyes while loading or on an unreachable page', async () => {
    let finish: (info: unknown) => void = () => {};
    h.page = { 'page-info': new Promise((resolve) => { finish = resolve; }) };
    await render(createElement(Popup));
    expect(text()).toContain('Looking at this page…');
    expect(container.querySelector('.popup-eyes')).toBeNull();
    await act(async () => {
      finish({
        job: {
          ...job, company: 'LinkedIn', title: 'Notifications', location: '',
          url: 'https://www.linkedin.com/notifications/', source: 'LinkedIn',
        },
        hasForm: false,
      });
    });
    await settle(() => expect(container.querySelector('.popup-eyes')).not.toBeNull());

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.failPage = true;
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Can’t read this page'));
    expect(container.querySelector('.popup-eyes')).toBeNull();
    expect(container.querySelector('input[aria-label="LinkedIn job highlighter"]')).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.popup-actions .btn.primary')?.getAttribute('aria-describedby'))
      .toBe('popup-unreachable-note');
  });

  it('keeps Mark as applied and Save for later on an application form that is not a posting', async () => {
    h.page = {
      'page-info': {
        job: {
          ...job, company: '', title: 'Apply', location: '', url: 'https://apply.example.com/form',
          urlKey: 'apply.example.com/form', source: 'apply.example.com', companyMeta: {}, requirements: undefined, tasks: undefined,
        },
        hasForm: true,
      },
      'form-info': { fields: 7, ready: 5 } satisfies FormInfo,
    };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Application form, 7 fields'));
    expect(text()).not.toContain('Job posting');
    expect(container.querySelector('.popup-eyes')).toBeNull();
    expect(button('Mark as applied')?.disabled).toBe(false);
    expect(button('Save for later')?.disabled).toBe(false);
    expect(button('Mark as applied')?.getAttribute('aria-describedby')).toBeNull();
  });

  it('disables Fill with a visible reason when the page has no fillable form fields', async () => {
    h.page = { 'page-info': { job, hasForm: false } };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Job posting'));
    const fill = () => container.querySelector<HTMLButtonElement>('.popup-actions .btn.primary')!;
    expect(fill().disabled).toBe(true);
    expect(fill().getAttribute('aria-describedby')).toBe('popup-fill-reason');
    expect(document.getElementById('popup-fill-reason')?.textContent).toContain('No form fields on this page.');
    expect(button('Open field panel')?.disabled).toBe(false);

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.page = { 'page-info': { job, hasForm: true }, 'form-info': { fields: 0, ready: 0 } satisfies FormInfo };
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Application form, 0 fields'));
    expect(fill().disabled).toBe(true);
    expect(fill().getAttribute('aria-describedby')).toBe('popup-fill-reason');
  });

  it('animates the googly eyes only when reduced motion is not requested', () => {
    const css = readFileSync(join(process.cwd(), 'src/entrypoints/popup/popup.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    expect(start).toBeGreaterThan(-1);
    expect(css.slice(0, start)).not.toMatch(/\.popup-(?:pupil|eye)[^{]*\{[^}]*animation/);
    const open = css.indexOf('{', start);
    let depth = 0;
    let end = open;
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++;
      else if (css[end] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    const block = css.slice(open, end + 1);
    expect(block).toContain('.popup-pupil');
    expect(block).toContain('animation: popup-look-around');
  });
});

function Drawer({ id, sync }: { id?: string; sync?: SyncStatus }) {
  const data = useStore();
  if (!data) return null;
  const open = data.applications.find((a) => a.id === id) ?? null;
  return createElement(AppDrawer, {
    app: open, resumeText: data.resumeText, sync, variants: data.variants,
    link: open ? data.variantLinks?.[open.id] : undefined, onClose: () => {},
  });
}
async function openDrawer(patch: Partial<Application> = {}, sync?: SyncStatus) {
  h.storage.set('applications', [{ ...app, ...patch }]);
  await render(createElement(Drawer, { id: app.id, sync }));
  await settle(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());
}
const tab = (name: string) => click(name);
const selected = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const save = () => click('Save changes');

describe('drawer', () => {
  it('keeps posting details that arrived while it was open and were not edited', async () => {
    await openDrawer();
    h.storage.set('applications', [{ ...app, requirements: ['From another device'], companyMeta: { salary: '€80k' } }]);
    await tab('Notes & posting');
    await enter(control<HTMLTextAreaElement>('Notes'), 'called them');
    await save();
    await settle(() => expect(stored().notes).toBe('called them'));
    expect(stored()).toMatchObject({ requirements: ['From another device'], companyMeta: { salary: '€80k' } });
  });

  it('saves a cleared list as empty and drops blank rows', async () => {
    await openDrawer({ requirements: ['TypeScript'], tasks: ['Ship'] });
    await tab('Requirements');
    await click('Add task');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove requirement 1"]')!.click());
    await save();
    await settle(() => expect(stored().requirements).toEqual([]));
    expect(stored().tasks).toEqual(['Ship']);
  });

  it('parses the pasted posting into the lists without repeating or replacing typed items', async () => {
    await openDrawer({ requirements: ['Know TypeScript'], companyMeta: { workMode: 'On-site' } });
    await tab('Notes & posting');
    await enter(control<HTMLTextAreaElement>('Posting text'),
      'Requirements:\n- Know TypeScript\n- Kubernetes\nYour tasks:\n- Run the API\nThis is a hybrid role. Full-time.');
    await tab('Requirements');
    await click('Parse from posting text');
    await save();
    await settle(() => expect(stored().tasks).toEqual(['Run the API']));
    expect(stored().requirements).toEqual(['Know TypeScript', 'Kubernetes']);
    expect(stored().companyMeta).toEqual({ workMode: 'On-site', employmentType: 'Full-time' });
  });

  it('reads company details, requirements and tasks from the link, filling only the gaps', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`<h1>Backend Engineer</h1><main>
      <h2>Requirements</h2><ul><li>Go</li></ul><h2>Responsibilities</h2><ul><li>Own the queue</li></ul>
      <p>Salary: €60,000. Full-time.</p></main>`)));
    await openDrawer({ url: 'https://jobs.acme.test/1', companyMeta: { salary: '€99k' } });
    await click('Read details');
    await settle(() => expect(text()).toContain('with 1 requirement and 1 task'));
    await save();
    await settle(() => expect(stored().requirements).toEqual(['Go']));
    expect(stored().tasks).toEqual(['Own the queue']);
    expect(stored().companyMeta).toMatchObject({ salary: '€99k', employmentType: 'Full-time' });
  });

  const ldPage = (description: string) =>
    `<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', title: 'Backend Engineer', hiringOrganization: { name: 'Acme' }, description,
    })}</script><h1>Backend Engineer</h1>`;

  it('saves the posting text read from the link, and says it was saved from the posting', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ldPage('<p>Build reliable APIs.</p>'))));
    await openDrawer({ url: 'https://jobs.acme.test/1' });
    await click('Read details');
    await settle(() => expect(text()).toContain('Posting text saved from the posting.'));
    await tab('Notes & posting');
    await settle(() => expect(control<HTMLTextAreaElement>('Posting text').value).toContain('Build reliable APIs.'));
    await save();
    await settle(() => expect(stored().postingText).toContain('Build reliable APIs.'));
  });

  it('never overwrites posting text the owner edited or cleared when reading the link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ldPage('<p>New text from the page.</p>'))));
    await openDrawer({ url: 'https://jobs.acme.test/1', postingText: 'My own text' });
    await click('Read details');
    await settle(() => expect(text()).toContain('Filled in from the posting'));
    await tab('Notes & posting');
    expect(control<HTMLTextAreaElement>('Posting text').value).toBe('My own text');
    await save();
    await settle(() => expect(stored().postingText).toBe('My own text'));
  });

  it('keeps cleared posting text cleared when reading the link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ldPage('<p>New text from the page.</p>'))));
    await openDrawer({ url: 'https://jobs.acme.test/1', postingText: '' });
    await click('Read details');
    await settle(() => expect(text()).toContain('Filled in from the posting'));
    await save();
    await settle(() => expect(stored().updatedAt).toBeGreaterThan(1));
    expect(stored().postingText).toBe('');
  });

  it('saves no posting text from the link when the setting is off', async () => {
    h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: false, savePostingText: false });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ldPage('<p>New text from the page.</p>'))));
    await openDrawer({ url: 'https://jobs.acme.test/1' });
    await click('Read details');
    await settle(() => expect(text()).toContain('Filled in from the posting'));
    expect(text()).not.toContain('Posting text saved from the posting.');
    await save();
    await settle(() => expect(stored().updatedAt).toBeGreaterThan(1));
    expect(stored()).not.toHaveProperty('postingText');
  });

  it('links to the profile for a missing resume text, and scores once there is one', async () => {
    await openDrawer({ requirements: ['TypeScript', 'Kubernetes'] });
    await tab('Resume fit');
    await settle(() => expect(container.querySelector('a[href="#profile"]')).not.toBeNull());
    expect(container.querySelector('a[href="#profile"]')?.getAttribute('target')).toBe('_blank');
    await act(async () => {
      const { browser } = await import('wxt/browser');
      await browser.storage.local.set({ resumeText: 'TypeScript developer' });
    });
    await settle(() => expect(text()).toContain('Missing keywords'));
    expect(container.querySelector('.fit-score strong')?.textContent).toMatch(/^\d+$/);
    expect(text()).toContain('Not coveredMissing: Kubernetes');
  });

  it('shows same-instant status events newest first by lifecycle, not stored order', async () => {
    const at = 5000;
    await openDrawer({
      status: 'rejected',
      history: [{ status: 'rejected', at }, { status: 'applied', at }],
    });
    await tab('History');
    await settle(() => expect(container.querySelectorAll('.history li')).toHaveLength(2));
    expect([...container.querySelectorAll('.history li')].map((row) => row.textContent)).toEqual([
      expect.stringContaining('Rejected'),
      expect.stringContaining('Applied'),
    ]);
  });

  it('moves between tabs with the arrow keys and offers no history for a new job', async () => {
    await render(createElement(Drawer, {}));
    await settle(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());
    expect(button('History')).toBeUndefined();
    const key = (name: string) => act(async () => {
      container.querySelector('[role="tablist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    });
    await key('ArrowLeft');
    expect(selected()).toBe('Notes & posting');
    await key('ArrowRight');
    expect(selected()).toBe('Overview');
  });

  it('shows the used résumé and turns a correction into a visible edit without touching the job', async () => {
    const first = {
      id: '6f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Backend', fileName: 'backend.pdf',
      type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1,
    };
    const second = {
      id: '7f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Frontend', fileName: 'frontend.pdf',
      type: 'application/pdf', size: 12, createdAt: 2, updatedAt: 2,
    };
    h.storage.set('variants', [first, second]);
    h.storage.set('variantLinks', { [app.id]: { variantId: first.id, at: 5, source: 'default', corrections: [] } });
    await openDrawer();
    const select = control<HTMLSelectElement>('Résumé used');
    expect(select.value).toBe(first.id);
    expect(text()).toContain('backend.pdf');
    expect(text()).toContain('Assumed from your last choice');

    await enter(select, second.id);
    await settle(() => expect((h.storage.get('variantLinks') as Record<string, unknown>)[app.id]).toMatchObject({
      variantId: second.id, source: 'chosen', corrections: [{ from: first.id, to: second.id, at: expect.any(Number) }],
    }));
    expect(stored()).toMatchObject({ updatedAt: 1, history: [{ status: 'saved', at: 1 }] });
    await settle(() => expect(text()).toContain('Changed '));
    expect(control<HTMLSelectElement>('Résumé used').value).toBe(second.id);
    expect(text()).toContain('Backend → Frontend');
  });

  it('names a deleted or missing variant instead of hiding its link, and still offers live ones', async () => {
    const deleted = {
      id: '8f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Old CV', fileName: 'old.pdf',
      type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1, deletedAt: 50,
    };
    const live = {
      id: '9f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Current CV', fileName: 'current.pdf',
      type: 'application/pdf', size: 10, createdAt: 2, updatedAt: 2,
    };
    h.storage.set('variants', [deleted, live]);
    h.storage.set('variantLinks', { [app.id]: { variantId: deleted.id, at: 5, source: 'chosen', corrections: [] } });
    await openDrawer();
    const select = control<HTMLSelectElement>('Résumé used');
    expect(select.selectedOptions[0]?.textContent).toBe('Old CV (deleted)');
    expect([...select.options].map((option) => option.textContent)).toEqual(['Old CV (deleted)', 'Current CV']);
    await enter(select, live.id);
    await settle(() => expect((h.storage.get('variantLinks') as Record<string, unknown>)[app.id]).toMatchObject({
      variantId: live.id, corrections: [{ from: deleted.id, to: live.id }],
    }));
    expect(control<HTMLSelectElement>('Résumé used').value).toBe(live.id);

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.storage.set('variantLinks', { [app.id]: { variantId: 'gone', at: 5, source: 'chosen', corrections: [] } });
    h.storage.set('variants', []);
    await render(createElement(Drawer, { id: app.id }));
    await settle(() => expect(text()).toContain('Variant missing'));
    expect(control<HTMLSelectElement>('Résumé used').selectedOptions[0]?.textContent).toBe('Variant missing');
  });

  it('opens the tab holding an invalid field instead of saving it', async () => {
    await openDrawer();
    await enter(control('Website'), 'not a link');
    await tab('History');
    await save();
    expect(selected()).toBe('Overview');
    expect(stored().updatedAt).toBe(1);
  });
});

describe('drawer loading scrim', () => {
  it('offers Close and dismisses on Escape or a scrim click', async () => {
    const close = vi.fn();
    await render(createElement(DrawerLoading, { onClose: close }));
    expect(container.querySelector('[role="dialog"][aria-label="Loading job"]')).not.toBeNull();
    await click('Close');
    expect(close).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(close).toHaveBeenCalledTimes(2);
    await act(async () => {
      container.querySelector('.scrim')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(close).toHaveBeenCalledTimes(3);
  });
});

function Profile() {
  const data = useStore();
  return data ? createElement(ProfilePage, { data }) : null;
}
const resumeBox = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="resume-text-h"]')!;
async function upload(name: string, content: string, type = 'text/plain') {
  const input = control('Resume (Lebenslauf)');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([content], name, { type })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
async function openProfile() {
  await render(createElement(Profile));
  await settle(() => expect(resumeBox().disabled).toBe(false));
}

const sync = (patch: Partial<SyncStatus> = {}): SyncStatus =>
  ({ url: 'https://jobs.example.com', enabled: true, pending: 0, pendingIds: [], ...patch });
const link = () => [...container.querySelectorAll('a')].find((el) => el.textContent === OPEN_IN_IZIPPLY);

describe('drawer link to the server', () => {
  it('opens the job on the server when sync is on', async () => {
    await openDrawer({}, sync());
    expect(link()?.getAttribute('href')).toBe('https://jobs.example.com/jobs/job-1');
    expect(link()?.getAttribute('target')).toBe('_blank');
  });

  it('has no link with sync off, or while the job’s own change is still waiting to send', async () => {
    await openDrawer({}, sync({ enabled: false }));
    expect(link()).toBeUndefined();
    await act(async () => root?.unmount());
    container.remove();
    await openDrawer({}, sync({ pending: 1, pendingIds: [app.id] }));
    expect(link()).toBeUndefined();
    await act(async () => root?.unmount());
    container.remove();
    await openDrawer();
    expect(link()).toBeUndefined();
  });
});

function Dashboard({ sync }: { sync?: SyncStatus }) {
  const data = useStore();
  return data ? createElement(Applications, { data, sync }) : null;
}
const board = (id: string, status: Application['status'], patch: Partial<Application> = {}): Application =>
  ({ ...app, id, company: `Co ${id}`, urlKey: id, status, history: [{ status, at: 1 }], ...patch });
const column = (name: string) => container.querySelector(`section.column[aria-label="${name}"]`)!;
const names = (el: Element) => [...el.querySelectorAll('.card-company')].map((c) => c.textContent);
/** A drop the way a browser delivers it: a drag from the card, then a drop on the column. */
async function drag(card: Element, onto: Element) {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' };
  const fire = (el: Element, type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    el.dispatchEvent(event);
  };
  await act(async () => {
    fire(card, 'dragstart');
    fire(onto, 'dragover');
    fire(onto, 'drop');
  });
}

describe('extension board', () => {
  beforeEach(() => {
    h.storage.set('applications', [
      board('a', 'saved'), board('b', 'filled'), board('c', 'applied'), board('d', 'interviewing'),
      board('e', 'offer'), board('f', 'rejected'), board('g', 'withdrawn'),
    ]);
  });

  it('has the web board’s columns in the web board’s order, with the same statuses in each', async () => {
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    const columns = [...container.querySelectorAll('.board > section')];
    expect(columns.map((c) => c.getAttribute('aria-label'))).toEqual(STAGES.map((stage) => stage.label));
    expect(columns.map((c) => c.querySelector('h3')?.textContent)).toEqual(STAGES.map((stage) => `${stage.label}${stage.statuses.length === 2 ? 2 : 1}`));
    expect(names(column('To send'))).toEqual(expect.arrayContaining(['Co a', 'Co b']));
    expect(column('To send').textContent).toContain('Filled, not sent');
    expect(column('Applied').textContent).not.toContain('Filled, not sent');
  });

  it('shows the streak beside the daily goal, and nothing when there is none', async () => {
    const now = new Date();
    const dayAt = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12).getTime();
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    expect([...container.querySelectorAll('.week .stat')].some((stat) => stat.querySelector('dt')?.textContent === 'Streak')).toBe(false);

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    h.storage.set('applications', [
      board('streak-today', 'applied', { appliedAt: dayAt(0) }),
      board('streak-yesterday', 'interviewing', { appliedAt: dayAt(1) }),
    ]);
    await render(createElement(Dashboard, {}));
    await settle(() => {
      const stat = [...container.querySelectorAll('.week .stat')]
        .find((entry) => entry.querySelector('dt')?.textContent === 'Streak');
      expect(stat?.querySelector('dd')?.textContent).toBe('2days in a row');
    });
  });

  it('folds Withdrawn below the columns and remembers whether it was left open', async () => {
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.closed')).not.toBeNull());
    const toggle = container.querySelector<HTMLButtonElement>('.closed .fold-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.closed-cards')).toBeNull();
    await act(async () => toggle.click());
    expect(names(container.querySelector('.closed-cards')!)).toEqual(['Co g']);
    expect(localStorage.getItem('jobfill:withdrawn-folded')).toBe('open');
    await act(async () => toggle.click());
    expect(localStorage.getItem('jobfill:withdrawn-folded')).toBe('folded');
  });

  it('dropping a job on a column sets that column’s status, and To send sets saved', async () => {
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    await drag(column('Applied').querySelector('.card')!, column('To send'));
    await settle(() => expect((h.storage.get('applications') as Application[]).find((a) => a.id === 'c')?.status).toBe('saved'));
    await drag(column('Offer').querySelector('.card')!, column('Interviewing'));
    await settle(() => expect((h.storage.get('applications') as Application[]).find((a) => a.id === 'e')?.status).toBe('interviewing'));
  });

  it('leaves a filled job filled when it is dropped on To send, where it already is', async () => {
    const edit = vi.spyOn(h.background, 'edit-application');
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    const filled = [...column('To send').querySelectorAll('.card')].find((c) => c.textContent?.includes('Co b'))!;
    await drag(filled, column('To send'));
    expect(edit).not.toHaveBeenCalled();
    await settle(() => expect((h.storage.get('applications') as Application[]).find((a) => a.id === 'b')?.status).toBe('filled'));
  });

  it('does not promise rejected mail in this browser', async () => {
    h.storage.set('applications', [board('a', 'applied')]);
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    expect(column('Rejected').textContent).toContain('Rejected jobs.');
    expect(column('Rejected').textContent).not.toContain('email');
  });

  it('compact mode ignores a saved list filter and lists every job newest applied first', async () => {
    h.storage.set('list-view:applications', 'q=NoSuchJob');
    h.storage.set('applications', [
      board('saved', 'saved', { appliedAt: undefined, updatedAt: 900 }),
      board('old', 'applied', { appliedAt: 1000, updatedAt: 100 }),
      board('same-old', 'applied', { appliedAt: 2000, updatedAt: 100 }),
      board('same-new', 'applied', { appliedAt: 2000, updatedAt: 500 }),
    ]);
    await render(createElement(Dashboard, { sync: sync() }));
    await settle(() => expect(container.querySelector('.compact-jobs')).not.toBeNull());
    // Let the persisted list view finish loading; it used to filter the compact list too.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(container.textContent).not.toContain('No jobs yet');
    expect(container.textContent).toContain('4 jobs tracked');
    expect([...container.querySelectorAll('.compact-company')].map((el) => el.textContent))
      .toEqual(['Co same-new', 'Co same-old', 'Co old', 'Co saved']);
    expect(container.textContent).toContain(OPEN_BOARD_IN_IZIPPLY);
    expect(container.textContent).toContain(OPEN_IN_IZIPPLY);
  });
});

describe('variant analytics fold', () => {
  const now = Date.now();
  const backend = {
    id: '6f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Backend', fileName: 'backend.pdf',
    type: 'application/pdf', size: 10, createdAt: 1, updatedAt: 1,
  };
  const frontend = {
    id: '7f2c1f3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Frontend', fileName: 'frontend.pdf',
    type: 'application/pdf', size: 10, createdAt: 2, updatedAt: 2,
  };

  it('stays closed by default, remembers opening, and shows counts before rates with the sample floor', async () => {
    localStorage.removeItem('jobfill:variant-stats-folded');
    const links: Record<string, unknown> = {};
    const jobs = Array.from({ length: 10 }, (_, index) => {
      const item = board(`b${index}`, 'applied', {
        appliedAt: now - 1000,
        history: index === 0 ? [{ status: 'applied', at: now - 1000 }, { status: 'interviewing', at: now }] : [{ status: 'applied', at: now - 1000 }],
      });
      links[item.id] = { variantId: backend.id, at: 1, source: 'chosen', corrections: [] };
      return item;
    });
    for (let index = 0; index < 7; index++) {
      const item = board(`f${index}`, 'applied', { appliedAt: now - 5 * 7 * 86_400_000, history: [{ status: 'applied', at: now - 5 * 7 * 86_400_000 }] });
      links[item.id] = { variantId: frontend.id, at: 1, source: 'chosen', corrections: [] };
      jobs.push(item);
    }
    const unlinked = board('u1', 'applied', { appliedAt: now - 1000, history: [{ status: 'applied', at: now - 1000 }] });
    jobs.push(unlinked);
    h.storage.set('applications', jobs);
    h.storage.set('variants', [backend, frontend]);
    h.storage.set('variantLinks', links);
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    const fold = container.querySelector<HTMLButtonElement>('.variant-stats-section .fold-toggle')!;
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.variant-stats')).toBeNull();

    await act(async () => fold.click());
    expect(container.querySelector('.variant-stats')).not.toBeNull();
    expect(localStorage.getItem('jobfill:variant-stats-folded')).toBe('open');
    expect(text()).toContain('Heard back 1 of 10 · 10%');
    expect(text()).toContain('Interviewed 1 of 10 · 10%');
    expect(text()).toContain('Too few to compare — 7 of 10 applications');
    expect(text()).toContain('No variant recorded');
    expect(text()).toContain('Not compared.');
    expect(text()).toContain('Uses this browser’s time zone');
    expect(text()).not.toContain('Heard back 1 of 14');

    await act(async () => {
      [...container.querySelectorAll<HTMLButtonElement>('.variant-stats .segmented button')]
        .find((button) => button.textContent === '4 weeks')!.click();
    });
    await settle(() => expect(text()).toContain('Too few to compare — 0 of 10 applications'));
    expect(text()).not.toContain('Too few to compare — 7 of 10 applications');
  });
  it('says in one line when no variant in the range reaches ten applications', async () => {
    localStorage.removeItem('jobfill:variant-stats-folded');
    const links: Record<string, unknown> = {};
    const jobs = Array.from({ length: 7 }, (_, index) => {
      const item = board(`b${index}`, 'applied', { appliedAt: now - 1000, history: [{ status: 'applied', at: now - 1000 }] });
      links[item.id] = { variantId: backend.id, at: 1, source: 'chosen', corrections: [] };
      return item;
    });
    h.storage.set('applications', jobs);
    h.storage.set('variants', [backend]);
    h.storage.set('variantLinks', links);
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('.variant-stats-section .fold-toggle')!.click());
    expect(text()).toContain('One variant has fewer than 10 applications in this range. Widen the range or keep going.');
    expect(text()).toContain('Too few to compare — 7 of 10 applications');
    expect(container.querySelector('.variant-meter')).toBeNull();
  });
});

describe('dashboard sidebar', () => {
  it('uses the shared sidebar groups, badges and shortcut hints', async () => {
    h.storage.set('applications', [app, { ...app, id: 'job-2' }]);
    h.storage.set('answers', [
      { id: 'a1', question: 'Q1', answer: 'A1', updatedAt: 1 },
      { id: 'a2', question: 'Q2', answer: 'A2', updatedAt: 1 },
      { id: 'a3', question: 'Q3', answer: 'A3', updatedAt: 1 },
    ]);
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.sidebar')).not.toBeNull());
    expect(container.querySelector('.rail')).toBeNull();

    const groups = [...container.querySelectorAll('.sidebar .nav-group')].map((group) => ({
      label: group.querySelector('.nav-label')?.textContent,
      links: [...group.querySelectorAll('a')].map((link) => link.querySelector('span')?.textContent),
    }));
    expect(groups).toEqual([
      { label: NAV_GROUP_DAILY, links: ['Jobs', 'Profile', 'Saved answers'] },
      { label: NAV_GROUP_TOOLS, links: ['Tools', 'Settings'] },
    ]);

    const links = [...container.querySelectorAll('.sidebar nav a')].map((link) => ({
      href: link.getAttribute('href'),
      shortcut: link.getAttribute('aria-keyshortcuts'),
      badge: link.querySelector('.badge')?.textContent ?? null,
      count: link.querySelector('.count')?.textContent ?? null,
    }));
    expect(links).toEqual([
      { href: '#applications', shortcut: 'Alt+Shift+1', badge: null, count: '2' },
      { href: '#profile', shortcut: 'Alt+Shift+2', badge: null, count: null },
      { href: '#answers', shortcut: 'Alt+Shift+3', badge: null, count: '3' },
      { href: '#tools', shortcut: 'Alt+Shift+4', badge: null, count: null },
      { href: '#settings', shortcut: 'Alt+Shift+5', badge: null, count: null },
    ]);
    expect(container.querySelectorAll('.sidebar .badge')).toHaveLength(0);
  });

  it('shows the backup notice on jobs but not on settings', async () => {
    h.storage.set('applications', [app]);
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.notice')?.textContent).toContain('You haven’t backed up yet.'));

    await act(async () => {
      location.hash = '#settings';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Settings'));
    expect(container.querySelector('.notice')).toBeNull();
    location.hash = '';
  });
});

describe('extension dashboard section groups', () => {
  function groups() {
    return [...container.querySelectorAll('section.section-group')].map((group) => ({
      heading: group.querySelector(':scope > h2, .compact-head h2')?.textContent,
      description: group.querySelector(':scope > h2 + p, .compact-head p')?.textContent ?? '',
      cards: [...group.querySelectorAll('h3')].map((heading) => heading.textContent),
    }));
  }

  it('groups settings into titled sections with descriptions and card headings', async () => {
    await render(createElement(Settings));
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Settings'));
    const settingsGroups = groups();
    expect(settingsGroups).toEqual([
      {
        heading: 'Sync & server',
        description: expect.stringMatching(/\S/),
        cards: ['Sync with your izipply server'],
      },
      {
        heading: 'Backup & data',
        description: expect.stringMatching(/\S/),
        cards: ['Backup', 'Documents'],
      },
      {
        heading: 'Notifications & preferences',
        description: expect.stringMatching(/\S/),
        cards: ['Appearance', 'Notifications', 'Filling forms'],
      },
    ]);
    for (const group of container.querySelectorAll('section.section-group')) {
      expect(group.getAttribute('aria-label')).toBe(group.querySelector('h2')?.textContent);
    }
  });

  it('groups profile basics, résumé and work history into titled sections', async () => {
    await openProfile();
    const profileGroups = groups();
    expect(profileGroups.map((group) => group.heading)).toEqual(['Basics', 'Résumé & variants', 'Work & education']);
    expect(profileGroups.every((group) => group.description.trim().length > 0)).toBe(true);
    expect(profileGroups[0]!.cards).toEqual([
      'Profile completeness', 'About you', 'Contact', 'Links', 'Languages', 'Work eligibility',
      'Voluntary self-identification',
    ]);
    expect(profileGroups[1]!.cards).toEqual(['Documents', 'Résumé variants', 'Resume text']);
    expect(profileGroups[2]!.cards).toEqual(['Experience', 'Education', 'Work experience', 'Education history']);
  });

  it('groups tools into a browser tools section with tool cards', async () => {
    await render(createElement(ToolsPage));
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Tools'));
    const [toolsGroup] = groups();
    expect(toolsGroup).toMatchObject({
      heading: 'Browser tools',
      description: expect.stringMatching(/\S/),
    });
    expect(toolsGroup!.cards).toEqual(['LinkedIn job highlighter']);
    await settle(() => expect(
      container.querySelector<HTMLInputElement>('input[aria-labelledby="linkedin-highlighter-name"]')?.checked,
    ).toBe(true));
  });

  it('groups saved answers under an answer library section', async () => {
    await render(createElement(AnswersPage, { answers: [] }));
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Saved answers'));
    const [answersGroup] = groups();
    expect(answersGroup).toMatchObject({
      heading: 'Answer library',
      description: expect.stringMatching(/save/i),
    });
    expect(container.querySelector('.section-group .empty h3')?.textContent).toBe('No saved answers yet');
  });

  it('groups applications into outcomes and a board/list section, with grouped compact jobs', async () => {
    h.storage.set('applications', [app]);
    await render(createElement(Dashboard, {}));
    await settle(() => expect(container.querySelector('.board')).not.toBeNull());
    expect(groups().map(({ heading, description }) => ({ heading, description }))).toEqual([
      { heading: 'Résumé outcomes', description: expect.stringMatching(/\S/) },
      { heading: 'Board & list', description: expect.stringMatching(/\S/) },
    ]);
    expect(container.querySelector('.board .column h3.column-head')).not.toBeNull();

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    await render(createElement(Dashboard, { sync: sync() }));
    await settle(() => expect(container.querySelector('.compact-jobs')).not.toBeNull());
    expect(container.querySelector('.compact-jobs .compact-head h2')?.textContent).toBe('Your jobs live in izipply');
    expect(container.querySelector('.compact-jobs .compact-head p')?.textContent).toMatch(/\S/);
  });

  it('lays section cards out in one column on narrow windows and two on wide ones without overflow', () => {
    const css = readFileSync(join(process.cwd(), 'src/entrypoints/dashboard/dashboard.css'), 'utf8');
    const grid = /\.section-grid\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(grid).toContain('grid-template-columns: minmax(0, 1fr)');
    const wide = /@media \(min-width: 1024px\)\s*\{\s*\.section-grid\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(wide).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toMatch(/\.section-grid\s*>\s*\*\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.section-group\s*>\s*h2\s*\+\s*p\s*\{[^}]*max-width:\s*70ch/);
  });
});

describe('extension page loading skeleton', () => {
  it('renders a clean dashboard-shaped skeleton with an accessible status', async () => {
    await render(createElement(PageLoading, { title: 'Settings' }));
    expect(container.querySelector('h1')?.textContent).toBe('Settings');
    const busy = container.querySelector('.page-loading[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Loading…');
    const skeletons = [...container.querySelectorAll('.skeleton')];
    expect(skeletons.length).toBeGreaterThan(5);
    expect(skeletons.every((skeleton) => skeleton.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(container.querySelectorAll('.page-loading .panel').length).toBe(5);
    expect(container.querySelectorAll('.page-loading .grid .panel')).toHaveLength(3);
  });
});

describe('popup notification section', () => {
  const events = [
    { id: 'e1', type: 'reply', kind: 'rejected', company: 'Acme', title: 'Developer', jobId: 'job-1', at: Date.now() },
    { id: 'e2', type: 'found', kind: 'offer', company: 'Foundco', title: 'Analyst', at: Date.now() },
    { id: 'e3', type: 'reply', kind: 'interview', company: 'Thirdco', title: 'Engineer', jobId: 'job-3', at: Date.now() },
    { id: 'e4', type: 'reply', kind: 'received', company: 'Fourthco', title: 'Lead', at: Date.now() },
  ];

  it('shows the newest three waiting events with kind chips and “and N more”, and clears the badge', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.storage.set('waitingNotifications', {
      url: 'https://jobs.example.com', generation: 'g', events, total: 5,
    });
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-new')).not.toBeNull());

    expect(container.querySelector('.popup-new h2')?.textContent).toBe('New');
    const rows = [...container.querySelectorAll<HTMLButtonElement>('.popup-new-row')];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Acme');
    expect(rows[0]!.textContent).toContain('Developer');
    expect(rows[0]!.querySelector('.status.s-rejected')?.textContent).toBe('Rejection');
    expect(rows[0]!.textContent).toContain('Today');
    expect(rows[1]!.querySelector('.status.s-offer')?.textContent).toBe('Job offer');
    expect(rows[2]!.querySelector('.status.s-interviewing')?.textContent).toBe('Interview invitation');
    expect(container.querySelector('.popup-new-more')?.textContent).toBe('and 2 more');
    expect(h.setBadge).toHaveBeenCalledWith({ text: '' });

    await act(async () => rows[0]!.click());
    expect(h.createTab).toHaveBeenCalledWith({ url: 'https://jobs.example.com/jobs/job-1' });
    await act(async () => rows[1]!.click());
    expect(h.createTab).toHaveBeenLastCalledWith({ url: 'https://jobs.example.com/' });
  });

  it('shows no New section when nothing is waiting', async () => {
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('Fill this form'));
    expect(container.querySelector('.popup-new')).toBeNull();
  });

  it('names a reply with no known job Unknown company without repeating its kind', async () => {
    h.storage.set('syncState', { url: 'https://jobs.example.com', token: 't', generation: 'g', cursor: 0, queue: [] });
    h.storage.set('waitingNotifications', {
      url: 'https://jobs.example.com', generation: 'g', total: 1,
      events: [{ id: 'no-job', type: 'reply', kind: 'unsorted', at: Date.now() }],
    });
    await render(createElement(Popup));
    await settle(() => expect(container.querySelector('.popup-new-row')).not.toBeNull());
    const row = container.querySelector('.popup-new-row')!;
    expect(row.querySelector('.popup-new-company')?.textContent).toBe('Unknown company');
    expect(row.querySelector('.status.s-saved')?.textContent).toBe('New email');
  });
});

function Settings() {
  const data = useStore();
  return data ? createElement(SettingsPage, { data }) : null;
}

describe('extension desktop notifications switch', () => {
  it('is off by default and explains a refused permission while staying off', async () => {
    h.permission = false;
    h.requestPermission.mockResolvedValue(false);
    await render(createElement(Settings));
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Settings'));
    const switchInput = [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Desktop notifications'))!.querySelector('input')!;
    expect(switchInput.checked).toBe(false);
    await act(async () => switchInput.click());
    await settle(() => expect(container.textContent).toContain('Desktop notifications weren’t allowed'));
    expect(switchInput.checked).toBe(false);
    expect((h.storage.get('settings') as { desktopNotifications?: boolean }).desktopNotifications).toBe(false);
  });

  it('reads off after the permission is removed, and baselines when turned on', async () => {
    h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: false, desktopNotifications: true });
    await render(createElement(Settings));
    await settle(() => expect(container.querySelector('h1')?.textContent).toBe('Settings'));
    const switchInput = [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Desktop notifications'))!.querySelector('input')!;
    expect(switchInput.checked).toBe(true);

    h.permission = false;
    await act(async () => { for (const listener of h.permissionListeners) listener(); });
    await settle(() => expect(switchInput.checked).toBe(false));

    h.permission = true;
    h.storage.set('notificationNotified', ['old']);
    await act(async () => { switchInput.click(); });
    await settle(() => expect(switchInput.checked).toBe(true));
    expect(h.requestPermission).toHaveBeenCalledTimes(1);
    expect(h.storage.get('notificationNotified')).toBeNull();
  });
});

describe('extension daily goal setting', () => {
  it('turns the daily goal prompt off in settings', async () => {
    h.storage.set('settings', { ...DEFAULT_SETTINGS, dailyGoalPrompt: true });
    await render(createElement(Settings));
    await settle(() => expect(container.textContent).toContain('Show today’s goal once a day'));
    const switchInput = [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Show today’s goal once a day'))!.querySelector('input')!;
    expect(switchInput.checked).toBe(true);
    await act(async () => switchInput.click());
    await settle(() => expect((h.storage.get('settings') as { dailyGoalPrompt?: boolean }).dailyGoalPrompt).toBe(false));
  });
});

describe('extension saved answer starters', () => {
  it('offers German and English starters to load and edit before saving', async () => {
    await render(createElement(AnswersPage, { answers: [] }));
    await settle(() => expect(text()).toContain('No saved answers yet'));
    await click('Add answer');
    await settle(() => expect(container.querySelector('form.answer')).not.toBeNull());
    const select = control<HTMLSelectElement>('Start from a template (optional)');
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual(['English', 'German']);

    await enter(select, 'de-gehalt');
    const question = control<HTMLInputElement>('Question, as forms word it');
    const answer = control<HTMLTextAreaElement>('Your answer');
    expect(question.value).toContain('Gehaltsvorstellungen');
    expect(answer.value).toContain('[Betrag]');

    await enter(question, 'Gehaltswunsch?');
    await enter(answer, '75.000 Euro brutto');
    expect(button('Save answer')?.disabled).toBe(false);
    await click('Save answer');
    await settle(() => expect(h.storage.get('answers')).toEqual([
      expect.objectContaining({ question: 'Gehaltswunsch?', answer: '75.000 Euro brutto' }),
    ]));
  });
});

describe('extension numerals and readiness labels', () => {
  /** Rules from a stylesheet, comments removed, including rules nested in @media blocks. */
  const rulesOf = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));
  const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

  it('sets counts and stats in the UI font with tabular numerals, leaving mono to key hints', () => {
    for (const file of ['src/entrypoints/dashboard/dashboard.css', 'src/entrypoints/popup/popup.css', 'src/ui/sidebar.css']) {
      for (const rule of rulesOf(read(file))) {
        if (rule.body.includes('var(--mono)')) expect(rule.selector, `${file} ${rule.selector}`).toContain('kbd');
      }
    }
    const checked: [string, string][] = [
      ['src/entrypoints/dashboard/dashboard.css', '.column-head .count'],
      ['src/entrypoints/dashboard/dashboard.css', '.drawer-section .count'],
      ['src/entrypoints/dashboard/dashboard.css', '.fit-score strong'],
      ['src/entrypoints/popup/popup.css', '.popup-meter-count'],
      ['src/entrypoints/popup/popup.css', '.popup-score'],
      ['src/ui/sidebar.css', '.sidebar .count'],
      ['src/ui/sidebar.css', '.badge'],
    ];
    for (const [file, selector] of checked) {
      const rule = rulesOf(read(file)).find((candidate) => candidate.selector === selector);
      expect(rule, `${file} ${selector}`).toBeDefined();
      expect(rule!.body, `${file} ${selector}`).toContain('font-variant-numeric: tabular-nums');
      expect(rule!.body, `${file} ${selector}`).not.toContain('var(--mono)');
    }
  });

  it('gives the readiness labels enough room for “Resume fit” on one line', () => {
    const label = rulesOf(read('src/entrypoints/popup/popup.css')).find((rule) => rule.selector === '.popup-ready-label');
    expect(label).toBeDefined();
    expect(label!.body).toContain('white-space: nowrap');
    expect(label!.body).toContain('overflow: hidden');
    expect(label!.body).toContain('text-overflow: ellipsis');
    const width = /width:\s*(\d+(?:\.\d+)?)px/.exec(label!.body)?.[1];
    expect(Number(width)).toBeGreaterThanOrEqual(64);
    expect(read('src/entrypoints/popup/popup.css')).not.toContain('.popup-fit .popup-ready-label');
  });

  it('lets long names wrap inside the dashboard instead of widening the page', () => {
    const dashboard = read('src/entrypoints/dashboard/dashboard.css');
    const nav = rulesOf(dashboard).find((rule) => rule.selector === '.ext-sidebar nav');
    expect(nav).toBeDefined();
    expect(nav!.body).toContain('min-width: 0');
    expect(nav!.body).not.toContain('flex: none');
    for (const selector of ['.resume p', '.resume .btn', '.drawer-head h2']) {
      expect(rulesOf(dashboard).some((rule) => rule.selector === selector && rule.body.includes('overflow-wrap: anywhere')), selector).toBe(true);
    }
    const drawerHead = rulesOf(dashboard).find((rule) => rule.selector === '.drawer-head');
    expect(drawerHead?.body).toContain('flex-wrap: wrap');
  });

  it('keeps fields, disclosures and row actions at 44px on coarse pointers', () => {
    const base = read('src/ui/base.css');
    expect(rulesOf(base).some((rule) => rule.selector.includes('input:not(') && rule.body.includes('min-height: 44px'))).toBe(true);
    expect(rulesOf(base).some((rule) => rule.selector === '.check' && rule.body.includes('min-height: 44px'))).toBe(true);
    const sidebar = read('src/ui/sidebar.css');
    expect(rulesOf(sidebar).some((rule) => rule.selector === '.sidebar nav a' && rule.body.includes('min-height: 44px'))).toBe(true);
    const pill = read('src/ui/sync-pill.css');
    expect(rulesOf(pill).some((rule) => rule.selector === '.sync-pill' && rule.body.includes('min-height: 44px'))).toBe(true);
    const popup = read('src/entrypoints/popup/popup.css');
    expect(rulesOf(popup).some((rule) => rule.selector === '.popup-toggle' && rule.body.includes('min-height: 44px'))).toBe(true);
    const dashboard = read('src/entrypoints/dashboard/dashboard.css');
    for (const selector of ['.drawer-tabs button, .fold-toggle, .toast button', '.row-actions > *']) {
      expect(rulesOf(dashboard).some((rule) => rule.selector === selector), selector).toBe(true);
    }
  });

  it('keeps the updated date on one line in a saved answer’s footer', async () => {
    await render(createElement(AnswersPage, {
      answers: [{
        id: 'a1', question: 'Wie hast du von dieser Stelle erfahren?',
        answer: 'Über die Unternehmenswebsite und eine Empfehlung aus meinem Netzwerk.',
        learnedFrom: 'Nordlicht Softwareentwicklung und Beratung GmbH', updatedAt: Date.UTC(2026, 11, 16, 12),
      }],
    }));
    await settle(() => expect(container.querySelector('.answer-foot')).not.toBeNull());
    const updated = container.querySelector('.answer-foot .nowrap');
    expect(updated?.textContent).toMatch(/^updated /);
  });
});

describe('profile resume text', () => {
  it('fills the text from an uploaded file, and follows a new file while untouched', async () => {
    await openProfile();
    await upload('cv.txt', 'First resume');
    await settle(() => expect(resumeBox().value).toBe('First resume'));
    expect(h.storage.get('resumeText')).toBe('First resume');
    await upload('cv2.txt', 'Second resume');
    await settle(() => expect(resumeBox().value).toBe('Second resume'));
  });

  it('keeps hand-edited text on upload until the owner asks for the file’s', async () => {
    await openProfile();
    await upload('cv.txt', 'First resume');
    await settle(() => expect(resumeBox().value).toBe('First resume'));
    await enter(resumeBox(), 'First resume, tweaked');
    await upload('cv2.txt', 'Second resume');
    await settle(() => expect(text()).toContain('your edits are kept'));
    expect(resumeBox().value).toBe('First resume, tweaked');
    await click('Replace with text from cv2.txt');
    await settle(() => expect(resumeBox().value).toBe('Second resume'));
  });

  it('warns about a file it can’t read and leaves the text', async () => {
    h.storage.set('resumeText', 'Pasted');
    await openProfile();
    await upload('cv.doc', 'binary', 'application/msword');
    await settle(() => expect(text()).toContain('Unsupported file. Paste your resume text'));
    expect(resumeBox().value).toBe('Pasted');
  });

  it('saves typed text when the page closes before the pause ends', async () => {
    await openProfile();
    await enter(resumeBox(), 'Typed');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(h.storage.get('resumeText')).toBe('Typed');
  });
});

describe('profile résumé variants', () => {
  const variants = () => h.storage.get('variants') as {
    id: string; name: string; note?: string; fileName: string; size: number; deletedAt?: number;
  }[];
  async function chooseVariantFile(input: HTMLInputElement, name: string, content: string) {
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([content], name, { type: 'application/pdf' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  }

  it('saves the current résumé, adds, edits, replaces and deletes variants with a tombstone', async () => {
    const legacy = { name: 'legacy.pdf', type: 'application/pdf', size: 9, dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' };
    h.storage.set('resume', legacy);
    await openProfile();
    expect(text()).toContain('0 of 6 variants. Variants use 0.0 MB of 30 MB.');

    await click('Save your résumé as a variant');
    await settle(() => expect(variants()).toHaveLength(1));
    const first = variants()[0]!;
    expect(first).toMatchObject({ name: 'legacy', fileName: 'legacy.pdf', size: 9 });
    expect(h.storage.get(`variant:${first.id}`)).toEqual(legacy);
    expect(text()).toContain('1 of 6 variants');

    await click('Add variant');
    await enter(control('Variant name'), 'Frontend, German');
    await enter(control<HTMLTextAreaElement>('Variant note'), 'One page');
    await chooseVariantFile(control('Variant file'), 'frontend.pdf', 'hello');
    await click('Save variant');
    await settle(() => expect(variants()).toHaveLength(2));
    const second = variants().find((variant) => variant.name === 'Frontend, German')!;
    expect(second).toMatchObject({ note: 'One page', fileName: 'frontend.pdf', size: 5 });
    expect(h.storage.get(`variant:${second.id}`)).toMatchObject({ name: 'frontend.pdf', size: 5 });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Edit legacy"]')!.click();
    });
    await enter(control('Name for legacy'), 'Backend');
    await enter(control<HTMLTextAreaElement>('Note for legacy'), 'Updated note');
    await click('Save variant');
    await settle(() => expect(variants().find((variant) => variant.id === first.id)).toMatchObject({
      name: 'Backend', note: 'Updated note',
    }));
    expect(variants().find((variant) => variant.id === first.id)?.id).toBe(first.id);

    const replace = container.querySelector<HTMLInputElement>('input[aria-label="Replace file for Backend"]')!;
    await chooseVariantFile(replace, 'backend-v2.pdf', 'newer');
    await settle(() => expect(variants().find((variant) => variant.id === first.id)).toMatchObject({
      fileName: 'backend-v2.pdf', size: 5,
    }));
    expect(h.storage.get(`variant:${first.id}`)).toMatchObject({ name: 'backend-v2.pdf', size: 5 });

    h.storage.set('variantLinks', {
      app1: { variantId: first.id, at: 10, source: 'chosen', corrections: [] },
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Delete Backend"]')!.click();
    });
    await settle(() => expect(variants().find((variant) => variant.id === first.id)?.deletedAt).toBeGreaterThan(0));
    expect(h.storage.has(`variant:${first.id}`)).toBe(false);
    expect((h.storage.get('variantLinks') as Record<string, unknown>).app1).toMatchObject({ variantId: first.id });
    expect(text()).toContain('1 of 6 variants');
    await settle(() => expect(text()).toContain('Deleted Backend'));
  });

  it('caps adding at six variants and keeps the form when the write fails', async () => {
    h.storage.set('variants', Array.from({ length: 6 }, (_, index) => ({
      id: crypto.randomUUID(), name: `Variant ${index}`, fileName: `cv-${index}.pdf`, type: 'application/pdf',
      size: 10, createdAt: 1, updatedAt: 1,
    })));
    await openProfile();
    expect(button('Add variant')?.disabled).toBe(true);
    expect(button('Save your résumé as a variant')).toBeUndefined();
    expect(text()).toContain('6 of 6 variants');
  });
});

describe('profile work history', () => {
  const experienceStored = () => h.storage.get('experience') as { title: string; company: string; current?: boolean }[];
  const educationStored = () => h.storage.get('education') as { school: string; degree: string; field: string }[];

  async function saveJob(title: string, company: string, startMonth = '') {
    await click('Add experience');
    await enter(control('Job title'), title);
    await enter(control('Company'), company);
    if (startMonth) await enter(control('Start month'), startMonth);
    await click('Save job');
    await settle(() => expect(text()).not.toContain('Save job'));
  }

  it('adds jobs newest first and edits, reorders and removes them with undo', async () => {
    await openProfile();
    expect(text()).toContain('No jobs added yet.');
    await saveJob('Software Developer', 'Kleine Werft AG', '2017-01');
    await saveJob('Senior Frontend Engineer', 'Nordwind Systeme GmbH', '2021-03');
    await settle(() => expect(experienceStored().map((entry) => entry.title)).toEqual(['Senior Frontend Engineer', 'Software Developer']));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Edit Senior Frontend Engineer"]')!.click();
    });
    await enter(control('Job title'), 'Staff Frontend Engineer');
    await act(async () => {
      container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    });
    await click('Save job');
    await settle(() => expect(experienceStored()[0]).toMatchObject({
      title: 'Staff Frontend Engineer', company: 'Nordwind Systeme GmbH', current: true, endMonth: '',
    }));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Move Staff Frontend Engineer down"]')!.click();
    });
    await settle(() => expect(experienceStored().map((entry) => entry.title)).toEqual(['Software Developer', 'Staff Frontend Engineer']));
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Move Staff Frontend Engineer down"]')!.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Move Software Developer up"]')!.disabled).toBe(true);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Remove Staff Frontend Engineer"]')!.click();
    });
    await settle(() => expect(experienceStored().map((entry) => entry.title)).toEqual(['Software Developer']));
    expect(text()).toContain('Removed Staff Frontend Engineer.');
    await click('Undo');
    await settle(() => expect(experienceStored().map((entry) => entry.title)).toEqual(['Software Developer', 'Staff Frontend Engineer']));
  });

  it('adds education with its dates, field and grade, and edits it in place', async () => {
    await openProfile();
    await click('Add education');
    await enter(control('School'), 'Universität Hamburg');
    await enter(control('Degree'), 'Master of Science');
    await enter(control('Field of study'), 'Informatik');
    await enter(control('Start month'), '2015-10');
    await enter(control('End month'), '2017-09');
    await enter(control('Grade'), '1.3');
    await click('Save education');
    await settle(() => expect(educationStored()).toEqual([{
      school: 'Universität Hamburg', degree: 'Master of Science', field: 'Informatik',
      startMonth: '2015-10', endMonth: '2017-09', years: '', grade: '1.3',
    }]));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Edit Universität Hamburg"]')!.click();
    });
    await enter(control('Grade'), '1.7');
    await click('Save education');
    await settle(() => expect(educationStored()[0]!.degree).toBe('Master of Science'));
    expect((h.storage.get('education') as { grade: string }[])[0]!.grade).toBe('1.7');
  });

  it('starts from the flat profile fields when history is empty, without overwriting them', async () => {
    h.storage.set('profile', {
      currentCompany: 'Alte Werft GmbH', currentTitle: 'Backend Engineer', location: 'Hamburg',
      school: 'Universität Lübeck', degree: 'Bachelor of Science', major: 'Informatik',
    });
    await openProfile();
    await click('Start from your current job');
    expect(control<HTMLInputElement>('Job title').value).toBe('Backend Engineer');
    expect(control<HTMLInputElement>('Company').value).toBe('Alte Werft GmbH');
    await click('Save job');
    await settle(() => expect(experienceStored()).toHaveLength(1));

    expect(button('Start from your current job')).toBeUndefined();
    expect(h.storage.get('profile')).toMatchObject({
      currentCompany: 'Alte Werft GmbH', currentTitle: 'Backend Engineer', school: 'Universität Lübeck',
    });

    await click('Start from your degree');
    expect(control<HTMLInputElement>('School').value).toBe('Universität Lübeck');
    expect(control<HTMLInputElement>('Degree').value).toBe('Bachelor of Science');
    expect(control<HTMLInputElement>('Field of study').value).toBe('Informatik');
    await click('Save education');
    await settle(() => expect(educationStored()[0]).toMatchObject({
      school: 'Universität Lübeck', degree: 'Bachelor of Science', field: 'Informatik',
    }));
    expect(button('Start from your degree')).toBeUndefined();
    expect(h.storage.get('profile')).toMatchObject({
      school: 'Universität Lübeck', degree: 'Bachelor of Science', major: 'Informatik',
    });
  });

  it('sanitizes before saving and reverts the list when storage refuses the write', async () => {
    await openProfile();
    await click('Add experience');
    await enter(control('Job title'), 'x'.repeat(130));
    await enter(control('Company'), '  Acme GmbH  ');
    await click('Save job');
    await settle(() => expect(experienceStored()[0]).toMatchObject({ title: 'x'.repeat(120), company: 'Acme GmbH' }));

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { browser } = await import('wxt/browser');
    const set = vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('storage full'));
    try {
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[aria-label^="Remove "]')!.click();
      });
      await settle(() => expect(text()).toContain('Couldn’t remove this job. Try again.'));
      expect(experienceStored()).toHaveLength(1);
    } finally {
      set.mockRestore();
      error.mockRestore();
    }
  });
});

describe('getting started checklist', () => {
  const stepState = () => [...container.querySelectorAll('.getting-started-step')].map((item) => ({
    label: item.querySelector('strong')?.textContent,
    done: item.hasAttribute('data-done'),
    action: item.querySelector('a')?.textContent ?? null,
  }));
  const progress = () => container.querySelector('.getting-started-progress');

  it('reads progress from stored profile, résumé and job state and disappears once complete', async () => {
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.getting-started')).not.toBeNull());
    expect(container.querySelector('.getting-started-count')?.textContent).toBe('0 of 3 done');
    expect(progress()?.getAttribute('aria-valuenow')).toBe('0');
    expect(stepState()).toEqual([
      { label: 'Add profile details', done: false, action: 'Add details' },
      { label: 'Upload your résumé', done: false, action: 'Add résumé' },
      { label: 'Save or apply to your first job', done: false, action: 'Add job' },
    ]);

    const { browser } = await import('wxt/browser');
    await act(async () => { await browser.storage.local.set({ profile: { firstName: 'Ada' } }); });
    await settle(() => expect(container.querySelector('.getting-started-count')?.textContent).toBe('1 of 3 done'));
    expect(progress()?.getAttribute('aria-valuenow')).toBe('1');
    expect(stepState()[0]).toEqual({ label: 'Add profile details', done: true, action: null });

    await act(async () => { await browser.storage.local.set({ resumeText: 'TypeScript and SQL' }); });
    await settle(() => expect(container.querySelector('.getting-started-count')?.textContent).toBe('2 of 3 done'));
    expect(stepState()[1]).toEqual({ label: 'Upload your résumé', done: true, action: null });
    expect(stepState()[2]).toEqual({ label: 'Save or apply to your first job', done: false, action: 'Add job' });

    await act(async () => { await browser.storage.local.set({ applications: [app] }); });
    await settle(() => expect(container.querySelector('.getting-started')).toBeNull());
    expect(h.storage.has(ONBOARDING_DISMISSED_KEY)).toBe(false);
  });

  it('keeps a dismissed checklist closed across reloads and records the local flag', async () => {
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.getting-started')).not.toBeNull());
    await click('Dismiss');
    await settle(() => expect(container.querySelector('.getting-started')).toBeNull());
    await settle(() => expect(h.storage.get(ONBOARDING_DISMISSED_KEY)).toBe(true));

    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.sidebar')).not.toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(container.querySelector('.getting-started')).toBeNull();
  });

  it('keeps the checklist open and says why when the dismissal cannot be saved', async () => {
    await render(createElement(App));
    await settle(() => expect(container.querySelector('.getting-started')).not.toBeNull());
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { browser } = await import('wxt/browser');
    const set = vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('storage full'));
    try {
      await click('Dismiss');
      await settle(() => expect(container.querySelector('.getting-started [role="alert"]')?.textContent)
        .toBe('Couldn’t dismiss. Try again.'));
      expect(container.querySelector('.getting-started')).not.toBeNull();
      expect(h.storage.has(ONBOARDING_DISMISSED_KEY)).toBe(false);
    } finally {
      set.mockRestore();
      error.mockRestore();
    }
  });

  it('does not count blank profile values or deleted résumé variants as progress', () => {
    const state = {
      profile: { firstName: '   ' },
      resume: null,
      resumeText: '  ',
      variants: [{ id: 'v1', name: 'Old', fileName: 'cv.pdf', type: 'application/pdf', size: 1, createdAt: 1, updatedAt: 1, deletedAt: 2 }],
      applications: [],
    };
    expect(onboardingProgress(state)).toMatchObject({ done: 0, complete: false });
    expect(onboardingProgress({
      ...state,
      variants: [{ id: 'v2', name: 'Current', fileName: 'cv.pdf', type: 'application/pdf', size: 1, createdAt: 1, updatedAt: 1 }],
    })).toMatchObject({ done: 1, complete: false });
  });
});
