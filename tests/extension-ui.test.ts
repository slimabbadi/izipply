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
  background: {} as Record<string, (message: Record<string, unknown>) => Promise<unknown>>,
}));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: structuredClone(h.storage.get(key)) }),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
          for (const listener of h.listeners) listener(items, 'local');
        },
      },
      onChanged: {
        addListener: (fn: never) => h.listeners.add(fn),
        removeListener: (fn: never) => h.listeners.delete(fn),
      },
    },
    tabs: {
      create: vi.fn(async () => undefined),
      query: async () => [{ id: 1 }],
      sendMessage: async (_tab: number, message: { type: string }) => h.page[message.type],
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      sendMessage: async (message: Record<string, unknown>) => h.background[String(message.type)]!(structuredClone(message)),
    },
    alarms: { create: async () => {}, get: async () => undefined, clear: async () => true },
  },
}));

import { editLocalApplication, updateLocalSettings } from '../src/lib/sync-client';
import type { ApplicationEdit } from '../src/lib/store';
import { useStore } from '../src/ui/useStore';
import { Popup } from '../src/entrypoints/popup/Popup';
import { AppDrawer } from '../src/entrypoints/dashboard/AppDrawer';
import { ProfilePage } from '../src/entrypoints/dashboard/ProfilePage';

h.background['edit-application'] = (message) => editLocalApplication(message.edit as ApplicationEdit);
h.background['update-settings'] = (message) => updateLocalSettings(message.patch as object);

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
  it('shows the terms, the form readiness and the ATS fit with its missing keywords', async () => {
    h.storage.set('resumeText', 'Five years of TypeScript');
    h.storage.set('resume', { name: 'cv.pdf', type: 'application/pdf', size: 1, dataUrl: 'data:application/pdf;base64,' });
    await render(createElement(Popup));
    await settle(() => expect(text()).toContain('5 of 8 fields ready to fill'));
    expect(Array.from(container.querySelectorAll('.popup-chips li'), (li) => li.textContent)).toEqual(['Remote', 'Full-time', '€70k']);
    expect(text()).toContain('cv.pdf');
    expect(text()).not.toContain('Kubernetes');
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
});

function Drawer({ id }: { id?: string }) {
  const data = useStore();
  if (!data) return null;
  const open = data.applications.find((a) => a.id === id) ?? null;
  return createElement(AppDrawer, { app: open, resumeText: data.resumeText, onClose: () => {} });
}
async function openDrawer(patch: Partial<Application> = {}) {
  h.storage.set('applications', [{ ...app, ...patch }]);
  await render(createElement(Drawer, { id: app.id }));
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

  it('links to the profile for a missing resume text, and scores once there is one', async () => {
    await openDrawer({ requirements: ['TypeScript', 'Kubernetes'] });
    await tab('ATS fit');
    expect(container.querySelector('a[href="#profile"]')?.getAttribute('target')).toBe('_blank');
    await act(async () => {
      const { browser } = await import('wxt/browser');
      await browser.storage.local.set({ resumeText: 'TypeScript developer' });
    });
    await settle(() => expect(text()).toContain('Missing keywords'));
    expect(container.querySelector('.fit-score strong')?.textContent).toMatch(/^\d+$/);
    expect(text()).toContain('Not coveredMissing: Kubernetes');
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

  it('opens the tab holding an invalid field instead of saving it', async () => {
    await openDrawer();
    await enter(control('Website'), 'not a link');
    await tab('History');
    await save();
    expect(selected()).toBe('Overview');
    expect(stored().updatedAt).toBe(1);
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
