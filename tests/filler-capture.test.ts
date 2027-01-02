import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, PageInfo, Status } from '../src/lib/types';

const state = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  background: {} as Record<string, (message: Record<string, unknown>) => Promise<unknown>>,
  storageListeners: new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>(),
  listener: null as null | ((msg: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown),
  cleanups: [] as (() => void)[],
  hasForm: true,
  fillCalls: 0,
  fillReport: { filled: 1, needsYou: 0, fields: [] as unknown[] },
}));

vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (config: unknown) => config }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[] | null) => {
          if (keys === null) return Object.fromEntries([...state.storage.entries()].map(([key, value]) => [key, structuredClone(value)]));
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.map((key) => [key, structuredClone(state.storage.get(key))]));
        },
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            state.storage.set(key, structuredClone(value));
            for (const listener of state.storageListeners) listener({ [key]: { newValue: structuredClone(value) } }, 'local');
          }
        },
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) state.storage.delete(key);
        },
      },
      onChanged: {
        addListener: (listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => { state.storageListeners.add(listener); },
        removeListener: (listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => { state.storageListeners.delete(listener); },
      },
    },
    runtime: {
      onMessage: { addListener: (fn: typeof state.listener) => { state.listener = fn; } },
      sendMessage: async (message: Record<string, unknown>) => state.background[String(message.type)]!(structuredClone(message)),
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
  },
}));
vi.mock('../src/lib/fill', () => ({
  looksLikeApplication: () => state.hasForm,
  fillPageWithUndo: vi.fn(async () => {
    state.fillCalls++;
    return { report: state.fillReport, undo: { writes: [], notUndone: [] } };
  }),
  captureAnswers: () => [],
  restoreUndo: () => ({ restored: 0, skipped: [], notUndone: [] }),
  describePage: () => [],
}));
vi.mock('../src/content/panel-loader', () => ({
  createPanelLoader: () => ({
    setVisible: vi.fn(), refresh: vi.fn(), destroy: vi.fn(), isOpen: false, open: vi.fn(async () => {}),
  }),
}));

// The wait for the owner's agreement has its own tests in consent.test.ts.
vi.mock('../src/lib/consent', () => ({ whenAgreed: (start: () => void) => start() }));
import content from '../src/entrypoints/content';
import { editLocalAnswer, replyToApplicationEdit } from '../src/lib/sync-client';
import type { AnswerEdit, ApplicationEdit } from '../src/lib/store';

state.background['edit-application'] = (message) => replyToApplicationEdit(message.edit as ApplicationEdit);
state.background['edit-answer'] = (message) => editLocalAnswer(message.edit as AnswerEdit);

const LI = 'https://www.linkedin.com';

function storedApps(): Application[] {
  return (state.storage.get('applications') as Application[] | undefined) ?? [];
}

function preload(apps: Application[]) {
  state.storage.set('applications', apps);
}

function application(id: string, fields: Partial<Application> = {}): Application {
  const at = Date.now() - 60_000;
  return {
    id,
    company: 'Nordlicht Systems',
    title: 'Backend Engineer',
    location: '',
    url: `https://nordlicht.teamtailor.com/jobs/${id}/apply`,
    urlKey: `nordlicht.teamtailor.com/jobs/${id}`,
    source: 'Teamtailor',
    status: 'applied',
    notes: '',
    appliedAt: at,
    history: [{ status: 'applied', at }],
    createdAt: at,
    updatedAt: at,
    ...fields,
  };
}

function jsonLd(title: string, company: string): string {
  return `<script type="application/ld+json">${JSON.stringify({
    '@type': 'JobPosting', title, hiringOrganization: { name: company },
  })}</script>`;
}

function postingHtml(id: string, role: string, company: string, options: { apply?: string; extra?: string } = {}) {
  const apply = options.apply ?? `<button aria-label="Easy Apply to this job">Easy Apply</button>`;
  return `<main>
    <section>
      <a href="${LI}/jobs/view/${id}/?trk=header">${role}</a>
      <a href="${LI}/company/company-${id}/life/" aria-label="Company, ${company}.">${company}</a>
      <a href="${LI}/company/company-${id}/life/">${company}302 followers</a>
    </section>
    ${apply}
    <div id="interop-outlet"></div>
    ${options.extra ?? ''}
  </main>`;
}

function formHtml(role: string, company: string, extra = ''): string {
  return `${jsonLd(role, company)}
    <main>
      <h1>${role}</h1>
      <form>
        <label>First name <input name="firstName"></label>
        <label>Last name <input name="lastName"></label>
        <label>Email <input type="email" name="email"></label>
        ${extra}
        <button type="button">Submit application</button>
      </form>
    </main>`;
}

function start(url: string, html: string, title: string, hasForm: boolean) {
  vi.stubGlobal('location', new URL(url));
  document.title = title;
  document.body.innerHTML = html;
  state.hasForm = hasForm;
  content.main({ onInvalidated: (fn: () => void) => state.cleanups.push(fn) } as never);
}

function fire(target: EventTarget, type: 'click' | 'input' | 'change' | 'submit') {
  const event = type === 'click'
    ? new MouseEvent('click', { bubbles: true, composed: true, cancelable: true })
    : new Event(type, { bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
}

function send(type: string) {
  return new Promise((resolve) => {
    expect(state.listener?.({ type }, {}, resolve)).toBe(true);
  });
}

async function settle(ms = 800) {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
}

function dialogInShadow(html: string): ShadowRoot {
  const shadow = document.querySelector('#interop-outlet')!.attachShadow({ mode: 'open' });
  shadow.innerHTML = html;
  return shadow;
}

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no browser-trusted events; mark the filler's document listeners' events trusted.
  const originalAdd = document.addEventListener.bind(document);
  const originalRemove = document.removeEventListener.bind(document);
  const wrappedListeners = new WeakMap<EventListenerOrEventListenerObject, EventListenerOrEventListenerObject>();
  vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
    if (typeof listener === 'function' && ['click', 'submit', 'input', 'change'].includes(type)) {
      const wrapped: EventListener = function (this: EventTarget, event: Event) {
        const trusted = new Proxy(event, {
          get(target, property) {
            if (property === 'isTrusted') return true;
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return (listener as EventListener).call(this, trusted);
      };
      wrappedListeners.set(listener, wrapped);
      originalAdd(type, wrapped, options);
      return;
    }
    originalAdd(type, listener, options);
  });
  vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
    const target = typeof listener === 'function' ? wrappedListeners.get(listener) ?? listener : listener;
    originalRemove(type, target, options);
  });
  state.storage.clear();
  state.storageListeners.clear();
  state.listener = null;
  state.cleanups = [];
  state.hasForm = true;
  state.fillCalls = 0;
  state.fillReport = { filled: 1, needsYou: 0, fields: [] };
  document.body.replaceChildren();
  document.title = '';
});

afterEach(() => {
  for (const cleanup of state.cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('a page on this computer', () => {
  const form = formHtml('Senior Product Engineer', 'Nordlicht Systems');

  it.each(['http://127.0.0.1:8764/#10', 'http://localhost:3000/jobs/1/apply', 'http://[::1]:5173/'])('is filled but never recorded: %s', async (url) => {
    start(url, form, 'Senior Product Engineer', true);
    await settle(0);
    fire(document.querySelector('input')!, 'input');
    fire(document.querySelector('form button')!, 'click');
    await settle();
    await send('fill');
    expect(state.fillCalls).toBe(1);
    fire(document.querySelector('form button')!, 'click');
    document.body.insertAdjacentHTML('beforeend', '<h1>Thank you for your application</h1>');
    await settle();
    expect(await send('mark-applied')).toBe(false);
    expect(await send('save-job')).toBe(false);
    await settle();
    expect(storedApps()).toEqual([]);
  });

  it.each([['http://127.0.0.1:8764/', 'filled'], ['https://jobs.example.com/thanks', 'applied']])(
    'a confirmation on %s leaves the filled job %s', async (url, status) => {
      preload([application('7', { title: 'Senior Product Engineer', status: 'filled' })]);
      start(url, `${jsonLd('Senior Product Engineer', 'Nordlicht Systems')}<h1>Thank you for your application</h1>`, 'Thanks', false);
      await settle();
      expect(storedApps()).toMatchObject([{ status }]);
    },
  );

  it('records the same steps on an employer’s page', async () => {
    start('https://jobs.example.com/jobs/1/apply', form, 'Senior Product Engineer', true);
    await settle(0);
    fire(document.querySelector('form button')!, 'click');
    await settle();
    expect(storedApps()).toMatchObject([{ company: 'Nordlicht Systems', status: 'applied' }]);
  });
});

describe('LinkedIn Easy Apply tracking', () => {
  it('never reads a newly picked posting as the one before it', async () => {
    const card = (id: string, title: string, company: string) => `<li data-job-id="${id}"><p>${title}</p><p>${company}</p></li>`;
    start(
      `${LI}/jobs/search/?currentJobId=502`,
      `<ul>${card('501', 'Data Engineer', 'Zweitwerk AG')}${card('502', 'Platform Engineer (m/w/d)', 'Drittwerk GmbH')}</ul>`,
      '(2) Data Engineer | Zweitwerk AG | LinkedIn',
      false,
    );
    await settle(0);
    expect((await send('page-info') as PageInfo).job).toMatchObject({ title: '', company: '', url: `${LI}/jobs/view/502/` });
    document.title = '(2) Platform Engineer (m/w/d) | Drittwerk GmbH | LinkedIn';
    expect((await send('page-info') as PageInfo).job).toMatchObject({ title: 'Platform Engineer', company: 'Drittwerk GmbH' });
  });

  it('logs once in English and remembers the posting from when Easy Apply opened', async () => {
    start(
      `${LI}/jobs/view/101/`,
      postingHtml('101', 'Software Developer (m/w/d)', 'Nordlicht Systems GmbH'),
      'Software Developer (m/w/d) | Nordlicht Systems GmbH | LinkedIn',
      false,
    );
    await settle(0);
    const pageInfo = await send('page-info') as PageInfo;
    expect(pageInfo.job).toMatchObject({
      title: 'Software Developer',
      company: 'Nordlicht Systems GmbH',
      url: `${LI}/jobs/view/101/`,
      urlKey: 'linkedin.com/jobs/view/101',
    });
    expect(pageInfo.easyApply).toBe(true);

    const shadow = dialogInShadow(`<div role="dialog" aria-label="Easy Apply">
      <label>Email <input name="email"></label>
      <button>Submit application</button>
      <button>Close</button>
    </div>`);
    const input = shadow.querySelector('input') as HTMLInputElement;
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    // The title and header can change after the dialog opens.
    document.title = 'Loading | Other Company | LinkedIn';
    document.querySelector('main section')!.remove();
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = '<p>Your application was sent to Nordlicht Systems GmbH!</p>';
    await settle();

    expect(state.fillCalls).toBe(0);
    expect(input.value).toBe('');
    const apps = storedApps();
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      company: 'Nordlicht Systems GmbH',
      title: 'Software Developer',
      url: `${LI}/jobs/view/101/`,
      status: 'applied',
      source: 'LinkedIn',
    });
    expect(apps[0]!.history.map((event) => event.status)).toEqual(['applied']);

    // The permanent posting status after applying is not a fresh submission.
    document.body.insertAdjacentHTML('beforeend', '<h2>Application status</h2><p>Application submitted</p>');
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]!.history).toHaveLength(1);
  });

  it('logs once in German', async () => {
    start(
      `${LI}/jobs/view/202/`,
      postingHtml('202', 'Backend Entwickler (m/w/d)', 'Beispielwerk GmbH', {
        apply: '<button aria-label="Einfach bewerben">Einfach bewerben</button>',
      }),
      'Backend Entwickler (m/w/d) | Beispielwerk GmbH | LinkedIn',
      false,
    );
    await settle(0);
    const shadow = dialogInShadow(`<div role="dialog"><p>Einfach bewerben</p><button>Bewerbung absenden</button></div>`);
    fire(document.querySelector('button[aria-label="Einfach bewerben"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = '<p>Ihre Bewerbung wurde an Beispielwerk GmbH gesendet!</p>';
    await settle();

    const apps = storedApps();
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ company: 'Beispielwerk GmbH', title: 'Backend Entwickler', status: 'applied' });
  });

  it('logs when the dialog leaves the submit step after a trusted submit click', async () => {
    start(`${LI}/jobs/view/203/`, postingHtml('203', 'Data Engineer', 'Zweitwerk AG'), 'Data Engineer | Zweitwerk AG | LinkedIn', false);
    await settle(0);
    const shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Submit application</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = '<div role="dialog">Easy Apply <p>Next step</p></div>';
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]).toMatchObject({ company: 'Zweitwerk AG', title: 'Data Engineer', status: 'applied' });
  });

  it('logs when the dialog closes after a trusted submit click', async () => {
    start(`${LI}/jobs/view/204/`, postingHtml('204', 'Platform Engineer', 'Drittwerk GmbH'), 'Platform Engineer | Drittwerk GmbH | LinkedIn', false);
    await settle(0);
    const shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Submit application</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.remove();
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]).toMatchObject({ company: 'Drittwerk GmbH', title: 'Platform Engineer', status: 'applied' });
  });

  it('logs nothing when a validation error keeps the dialog on the submit step, even after closing it', async () => {
    start(`${LI}/jobs/view/205/`, postingHtml('205', 'Site Reliability Engineer', 'Viertwerk AG'), 'Site Reliability Engineer | Viertwerk AG | LinkedIn', false);
    await settle(0);
    const shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Submit application</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = `<div role="dialog">Easy Apply
      <p>Please enter a valid email address</p>
      <button>Submit application</button>
    </div>`;
    await settle();
    expect(storedApps()).toHaveLength(0);

    shadow.querySelector('[role="dialog"]')!.remove();
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('logs nothing when the dialog is closed or discarded unsent', async () => {
    start(`${LI}/jobs/view/206/`, postingHtml('206', 'Frontend Engineer', 'Fuenftwerk GmbH'), 'Frontend Engineer | Fuenftwerk GmbH | LinkedIn', false);
    await settle(0);
    const shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Discard</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    await settle(0);
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.remove();
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('logs nothing when opening an already applied job, and leaves a filled job filled', async () => {
    const at = Date.now() - 60_000;
    preload([application('303', {
      company: 'Nordlicht Systems GmbH',
      title: 'Software Developer',
      url: `${LI}/jobs/view/303/`,
      urlKey: 'linkedin.com/jobs/view/303',
      source: 'LinkedIn',
      status: 'filled',
      appliedAt: undefined,
      history: [{ status: 'filled', at }],
    })]);
    start(
      `${LI}/jobs/view/303/`,
      postingHtml('303', 'Software Developer', 'Nordlicht Systems GmbH', {
        apply: '<h2>Application status</h2><p>Application submitted</p>',
      }),
      'Software Developer | Nordlicht Systems GmbH | LinkedIn',
      false,
    );
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]!.status).toBe('filled');
    expect(storedApps()[0]!.history.map((event) => event.status)).toEqual(['filled']);
  });

  it('logs a light-DOM Easy Apply dialog submission', async () => {
    start(
      `${LI}/jobs/view/207/`,
      postingHtml('207', 'Security Engineer', 'Sechstwerk AG', {
        extra: '<div role="dialog"><p>Easy Apply</p><button>Submit application</button></div>',
      }),
      'Security Engineer | Sechstwerk AG | LinkedIn',
      false,
    );
    await settle(0);
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(document.querySelector('[role="dialog"] button')!, 'click');
    document.body.insertAdjacentHTML('beforeend', '<p>Your application was sent to Sechstwerk AG!</p>');
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]).toMatchObject({ company: 'Sechstwerk AG', title: 'Security Engineer', status: 'applied' });
  });

  it('logs two different Easy Apply jobs in one tab session within ten seconds', async () => {
    start(`${LI}/jobs/view/401/`, postingHtml('401', 'Software Developer', 'Nordlicht Systems GmbH'), 'Software Developer | Nordlicht Systems GmbH | LinkedIn', false);
    await settle(0);
    let shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Submit application</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = '<p>Your application was sent to Nordlicht Systems GmbH!</p>';
    await settle();
    expect(storedApps()).toHaveLength(1);

    vi.stubGlobal('location', new URL(`${LI}/jobs/view/402/`));
    document.title = 'Data Engineer | Zweitwerk AG | LinkedIn';
    document.body.innerHTML = postingHtml('402', 'Data Engineer', 'Zweitwerk AG');
    shadow = dialogInShadow('<div role="dialog">Easy Apply <button>Submit application</button></div>');
    fire(document.querySelector('button[aria-label="Easy Apply to this job"]')!, 'click');
    fire(shadow.querySelector('button')!, 'click');
    shadow.querySelector('[role="dialog"]')!.innerHTML = '<p>Your application was sent to Zweitwerk AG!</p>';
    await settle();

    const apps = storedApps();
    expect(apps).toHaveLength(2);
    expect(apps.map((app) => `${app.company}:${app.title}`).sort()).toEqual([
      'Nordlicht Systems GmbH:Software Developer',
      'Zweitwerk AG:Data Engineer',
    ]);
  });

  it('leaves easyApply out of page-info for a plain Apply posting and for an unselected results page', async () => {
    start(
      `${LI}/jobs/view/501/`,
      postingHtml('501', 'Software Developer', 'Nordlicht Systems GmbH', { apply: '<button>Apply</button>' }),
      'Software Developer | Nordlicht Systems GmbH | LinkedIn',
      false,
    );
    await settle(0);
    const plain = await send('page-info') as PageInfo;
    expect(plain).not.toHaveProperty('easyApply');
    expect(plain.job).toMatchObject({ title: 'Software Developer', company: 'Nordlicht Systems GmbH' });

    for (const cleanup of state.cleanups.splice(0)) cleanup();
    start(
      `${LI}/jobs/search-results/?keywords=fullstack`,
      '<main><ul><li><a href="/jobs/view/999/">Fullstack Developer</a><p>Nordlicht Systems</p></li></ul></main>',
      '(3) fullstack Jobs in Munich | LinkedIn',
      false,
    );
    await settle(0);
    const search = await send('page-info') as PageInfo;
    expect(search.job).toMatchObject({ title: '', company: '', source: 'LinkedIn' });
    expect(search).not.toHaveProperty('easyApply');
  });

  it('still matches a stored LinkedIn job keyed by currentJobId', async () => {
    preload([application('old', {
      url: `${LI}/jobs/search?currentJobId=101`,
      urlKey: 'linkedin.com/jobs/search?currentJobId=101',
      source: 'LinkedIn',
      status: 'applied',
    })]);
    start(
      `${LI}/jobs/view/101/`,
      postingHtml('101', 'Software Developer', 'Nordlicht Systems GmbH', { apply: '<button>Apply</button>' }),
      'Software Developer | Nordlicht Systems GmbH | LinkedIn',
      false,
    );
    await settle(0);
    const info = await send('page-info') as PageInfo;
    expect(info.existing?.id).toBe('old');
  });
});

describe('generic confirmation recovery', () => {
  it('logs the remembered form job when a new confirmation appears after a multi-step SPA navigation', async () => {
    start(
      'https://nordlicht.teamtailor.com/jobs/701/apply',
      formHtml('Backend Engineer', 'Nordlicht Systems'),
      'Backend Engineer | Nordlicht Systems',
      true,
    );
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    expect(storedApps()).toHaveLength(0);

    // The next step has no fields and a different URL, but it is the same posting.
    vi.stubGlobal('location', new URL('https://nordlicht.teamtailor.com/jobs/701/review'));
    state.hasForm = false;
    document.body.innerHTML = `${jsonLd('Backend Engineer', 'Nordlicht Systems')}<main><p>Review your application.</p></main>`;
    await settle();
    expect(storedApps()).toHaveLength(0);

    // The thank-you page has a different URL and even a different page title.
    vi.stubGlobal('location', new URL('https://nordlicht.teamtailor.com/thanks'));
    document.title = 'Thank you | Confirmation Page Co';
    document.body.innerHTML = `${jsonLd('Thank you', 'Confirmation Page Co')}<main><h1>Thank you for applying!</h1></main>`;
    await settle();

    const apps = storedApps();
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ company: 'Nordlicht Systems', title: 'Backend Engineer', status: 'applied' });
  });

  it('logs nothing when a confirmation appears on a page where the owner did nothing', async () => {
    start('https://nordlicht.teamtailor.com/jobs/702/apply', formHtml('Backend Engineer', 'Nordlicht Systems'), 'Backend Engineer | Nordlicht Systems', true);
    await settle(0);
    document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying!</p>');
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('logs nothing when a page already shows a confirmation on load', async () => {
    start(
      'https://nordlicht.teamtailor.com/thanks',
      `${jsonLd('Backend Engineer', 'Nordlicht Systems')}<main><h1>Thank you for applying!</h1></main>`,
      'Thank you | Nordlicht Systems',
      false,
    );
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('clears the remembered job when navigating to a different posting without a confirmation', async () => {
    start('https://nordlicht.teamtailor.com/jobs/703/apply', formHtml('Backend Engineer', 'Nordlicht Systems'), 'Backend Engineer | Nordlicht Systems', true);
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');

    vi.stubGlobal('location', new URL('https://nordlicht.teamtailor.com/jobs/704/apply'));
    state.hasForm = false;
    document.title = 'Data Engineer | Zweitwerk AG';
    document.body.innerHTML = `${jsonLd('Data Engineer', 'Zweitwerk AG')}<main><h1>Data Engineer</h1></main>`;
    await settle();

    document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying!</p>');
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('counts an izipply fill as working in the form and upgrades the filled job on confirmation', async () => {
    state.fillReport = { filled: 2, needsYou: 0, fields: [] };
    start('https://nordlicht.teamtailor.com/jobs/705/apply', formHtml('Backend Engineer', 'Nordlicht Systems'), 'Backend Engineer | Nordlicht Systems', true);
    await settle(0);
    await send('fill');
    expect(state.fillCalls).toBe(1);
    expect(storedApps()[0]!.status).toBe('filled');

    document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying!</p>');
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]!.status).toBe('applied');
    expect(storedApps()[0]!.history.map((event) => event.status)).toEqual(['filled', 'applied']);
  });

  it.each<Status>(['interviewing', 'offer', 'rejected'])('never moves a job already %s back to applied', async (status) => {
    const at = Date.now() - 60_000;
    const existing = application('706', {
      company: 'Nordlicht Systems',
      title: 'Backend Engineer',
      url: 'https://nordlicht.teamtailor.com/jobs/706/apply',
      urlKey: 'nordlicht.teamtailor.com/jobs/706',
      status,
      history: [{ status: 'applied', at }, { status, at: at + 1000 }],
      appliedAt: at,
      updatedAt: at + 1000,
    });
    preload([existing]);
    start('https://nordlicht.teamtailor.com/jobs/706/apply', formHtml('Backend Engineer', 'Nordlicht Systems'), 'Backend Engineer | Nordlicht Systems', true);
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying!</p>');
    await settle();

    const stored = storedApps()[0]!;
    expect(stored.status).toBe(status);
    expect(stored.history.map((event) => event.status)).toEqual(['applied', status]);
    expect(stored.appliedAt).toBe(at);
  });
});

describe('survey pages are never logged as applications', () => {
  it('ignores a survey path on an ATS host whichever way it is submitted or filled', async () => {
    start(
      'https://nordlicht.teamtailor.com/jobs/801/survey',
      formHtml('Backend Engineer', 'Nordlicht Systems'),
      'Backend Engineer | Nordlicht Systems',
      true,
    );
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    fire(document.querySelector('button[type="button"]')!, 'click');
    fire(document.querySelector('form')!, 'submit');
    expect(state.listener?.({ type: 'fill' }, {}, vi.fn())).toBeUndefined();
    document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying!</p>');
    await settle();
    expect(state.fillCalls).toBe(0);
    expect(storedApps()).toHaveLength(0);
  });

  it('ignores a survey page recognised by its heading after an application', async () => {
    start(
      'https://nordlicht.teamtailor.com/jobs/802/apply',
      `${formHtml('Backend Engineer', 'Nordlicht Systems').replace('<h1>Backend Engineer</h1>', '<h1>Equal Opportunities Survey</h1>')}`,
      'Equal Opportunities Survey | Nordlicht',
      true,
    );
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    fire(document.querySelector('button[type="button"]')!, 'click');
    fire(document.querySelector('form')!, 'submit');
    await settle();
    expect(storedApps()).toHaveLength(0);
  });

  it('still logs a real application form that contains equal-opportunity questions', async () => {
    start(
      'https://nordlicht.teamtailor.com/jobs/803/apply',
      formHtml('Backend Engineer', 'Nordlicht Systems', `<h2>Equal Opportunities Survey</h2>
        <fieldset><legend>Gender</legend><label><input type="radio" name="gender" value="female"> Female</label></fieldset>`),
      'Backend Engineer | Nordlicht Systems',
      true,
    );
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    fire(document.querySelector('button[type="button"]')!, 'click');
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]).toMatchObject({ company: 'Nordlicht Systems', title: 'Backend Engineer', status: 'applied' });
  });
});

describe('forms that say nothing about a job', () => {
  const APP = 'https://bot.example/app';
  const html = `<main><h1>Luna</h1><form>
    <label>Name <input name="name"></label><label>Email <input type="email" name="email"></label><label>Message <input name="message"></label>
    <button type="button">Send</button></form></main>`;
  const uiRoots: ShadowRoot[] = [];

  beforeEach(() => {
    uiRoots.length = 0;
    const attach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
      const root = attach.call(this, init);
      uiRoots.push(root);
      return root;
    });
  });
  const button = (label: string) => uiRoots.flatMap((root) => [...root.querySelectorAll('button')]).find((el) => el.textContent === label);

  it('asks once instead of logging, and logs the page it asked about when the owner says so', async () => {
    start(APP, html, 'Luna', true);
    await settle(0);
    fire(document.querySelector('main button')!, 'click');
    await settle(0);
    expect(storedApps()).toHaveLength(0);
    const answer = button('Mark as applied');
    expect(answer).toBeDefined();
    document.querySelector('h1')!.textContent = 'Something else';
    answer!.click();
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]).toMatchObject({ title: 'Luna', status: 'applied', url: APP });
  });

  it('does not ask again for each message sent from the same page', async () => {
    start(APP, html, 'Luna', true);
    await settle(0);
    fire(document.querySelector('form')!, 'submit');
    await settle(13_000);
    expect(button('Mark as applied')).toBeUndefined();
    fire(document.querySelector('form')!, 'submit');
    await settle(0);
    expect(button('Mark as applied')).toBeUndefined();
    expect(storedApps()).toHaveLength(0);
  });

  it.each([
    ['Thank you for your interest!', []],
    ['Successfully submitted!', []],
    ['Thank you for your application!', [{ title: 'Luna', status: 'applied' }]],
  ])('after "%s" logs only what the message itself calls an application', async (message, logged) => {
    start(APP, html, 'Luna', true);
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    fire(document.querySelector('main button')!, 'click');
    document.querySelector('form')!.outerHTML = `<p>${message}</p>`;
    await settle();
    expect(storedApps()).toMatchObject(logged);
    expect(storedApps()).toHaveLength(logged.length);
  });

  it('asks when only the confirmation shows that the form was sent', async () => {
    start(APP, html, 'Luna', true);
    await settle(0);
    fire(document.querySelector('input[name="email"]')!, 'input');
    document.querySelector('form')!.outerHTML = '<p>Thank you for your interest!</p>';
    await settle();
    expect(storedApps()).toHaveLength(0);
    expect(button('Mark as applied')).toBeDefined();
  });

  it('saves no posting text from the question when the owner turned that off', async () => {
    state.storage.set('settings', { savePostingText: false });
    start(APP, `<article>${'A long text about the bot. '.repeat(10)}</article>${html}`, 'Luna', true);
    await settle(0);
    fire(document.querySelector('main button')!, 'click');
    await settle(0);
    button('Mark as applied')!.click();
    await settle();
    expect(storedApps()).toHaveLength(1);
    expect(storedApps()[0]!.postingText).toBeUndefined();
  });

  it('logs without asking after an izipply fill, which only an application gets', async () => {
    start(APP, html, 'Luna', true);
    await settle(0);
    const filled = send('fill');
    await settle();
    await filled;
    fire(document.querySelector('main button')!, 'click');
    await settle();
    expect(storedApps()).toMatchObject([{ title: 'Luna', status: 'applied' }]);
  });

  it('keeps two applications whose posting ID follows the apply step as two jobs', async () => {
    for (const [id, role] of [['ba5c39d4-db94-42a7-a839-453d1aba1f01', 'Backend Engineer'], ['ba5c39d4-db94-42a7-a839-453d1aba1f02', 'Data Engineer']] as const) {
      start(`https://nordlicht.example/careers/applications/apply/${id}/form`, html.replace('Luna', role), role, true);
      await settle(0);
      fire(document.querySelector('main button')!, 'click');
      await settle();
      for (const cleanup of state.cleanups.splice(0)) cleanup();
    }
    expect(storedApps().map((app) => app.title).sort()).toEqual(['Backend Engineer', 'Data Engineer']);
  });
});
