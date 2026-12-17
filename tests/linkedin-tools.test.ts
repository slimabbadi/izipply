import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLinkedInHighlights, linkedInJobEvidence, zeroMatchSelectors } from '../src/content/linkedin-highlights';
import { createLinkedInMatcher, LINKEDIN_HOST } from '../src/lib/linkedin-match';
import { LINKEDIN_MISMATCH_ATTRIBUTE } from '../src/lib/linkedin-health';
import { getToolEnabled, setToolEnabled, TOOLS, watchToolEnabled } from '../src/lib/tools';
import { LINKEDIN_SETTLE_MS, mountLinkedInHighlighter } from '../src/entrypoints/linkedin.content';
import type { Application } from '../src/lib/types';

const storage = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
  const get = vi.fn(async (key: string) => ({ [key]: values.get(key) }));
  async function set(items: Record<string, unknown>) {
    for (const [key, value] of Object.entries(items)) {
      values.set(key, value);
      for (const listener of listeners) listener({ [key]: { newValue: value } }, 'local');
    }
  }
  return { values, listeners, get, set };
});

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: storage.get, set: storage.set },
      onChanged: {
        addListener: (listener: Parameters<typeof storage.listeners.add>[0]) => storage.listeners.add(listener),
        removeListener: (listener: Parameters<typeof storage.listeners.delete>[0]) => storage.listeners.delete(listener),
      },
    },
  },
}));
vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (config: unknown) => config }));

const tool = TOOLS.linkedinHighlighter;
const toolKey = 'tool:linkedin-highlighter';
const origin = `https://www.${LINKEDIN_HOST}`;
const fixture = readFileSync(join(__dirname, 'fixtures', 'linkedin-jobs.html'), 'utf8');
const badge = '[data-jobfill-linkedin-badge]';
const marker = '[data-jobfill-linkedin-status]';
const cleanups: (() => void)[] = [];

beforeEach(() => {
  storage.values.clear();
  storage.listeners.clear();
  storage.get.mockClear();
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'readyState');
  Reflect.deleteProperty(window, 'navigation');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tool preferences', () => {
  it('defaults every tool to on for a fresh install', async () => {
    for (const entry of Object.values(TOOLS)) expect(await getToolEnabled(entry)).toBe(true);
  });

  it('keeps the highlighter off when the owner turned it off, persists explicit values, and falls back on invalid values', async () => {
    await setToolEnabled(tool, false);
    expect(storage.values.get(toolKey)).toBe(false);
    expect(await getToolEnabled(tool)).toBe(false);
    await setToolEnabled(tool, true);
    expect(storage.values.get(toolKey)).toBe(true);
    expect(await getToolEnabled(tool)).toBe(true);
    await storage.set({ [toolKey]: 'true' });
    expect(await getToolEnabled(tool)).toBe(true);
  });

  it('publishes live changes and ignores a stale initial read and changes after unsubscribe', async () => {
    const changed = vi.fn();
    let finishRead: (value: Record<string, unknown>) => void = () => {};
    storage.get.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    const stop = watchToolEnabled(tool, changed);
    cleanups.push(stop);
    await setToolEnabled(tool, true);
    finishRead({ [toolKey]: false });
    await Promise.resolve();
    expect(changed.mock.calls).toEqual([[true]]);

    await storage.set({ [toolKey]: undefined });
    expect(changed.mock.calls).toEqual([[true], [true]]);
    stop();
    await setToolEnabled(tool, true);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

function application(id: string, fields: Partial<Application>): Application {
  const at = new Date(2026, 10, 12).getTime();
  return {
    id, company: '', title: '', location: '', url: `${origin}/jobs/view/${id}`, urlKey: '',
    status: 'applied', source: '', notes: '', history: [{ status: 'applied', at }], createdAt: at, updatedAt: at,
    ...fields,
  };
}

function mountLinkedIn() {
  vi.stubGlobal('location', new URL(`${origin}/jobs/search/?currentJobId=101`));
  document.body.innerHTML = new DOMParser().parseFromString(fixture, 'text/html').body.innerHTML;
  cleanups.push(mountLinkedInHighlighter());
}

const jobs = [
  application('101', { status: 'offer' }),
  application('202', { status: 'rejected', history: [] }),
  application('303', { company: 'Example Studio', title: 'Product Designer', url: 'https://example.com/designer' }),
  application('404', { status: 'filled' }),
];

it('decorates current and recycled cards and the header by default, then removes all marks when switched off', async () => {
  await storage.set({ applications: jobs });
  mountLinkedIn();
  await vi.waitFor(() => expect(storage.get).toHaveBeenCalledWith(toolKey));
  await vi.waitFor(() => {
    const labels = Array.from(document.querySelectorAll(badge), (node) => node.textContent);
    expect(labels).toEqual(['Applied · 12 Nov', 'Rejected', 'Possibly applied', 'Applied · 12 Nov']);
  });
  expect(document.querySelectorAll(marker)).toHaveLength(4);
  expect(document.querySelector('[data-job-id="404"]')?.hasAttribute('data-jobfill-linkedin-status')).toBe(false);

  const recycled = document.querySelector('[data-occludable-job-id="101"]');
  expect(recycled).not.toBeNull();
  recycled?.setAttribute('data-occludable-job-id', '505');
  await vi.waitFor(() => expect(recycled?.querySelector(badge)).toBeNull());

  await storage.set({ applications: [application('101', { status: 'rejected', history: [] })] });
  await vi.waitFor(() => expect(document.querySelector('article')?.querySelector(badge)?.textContent).toBe('Rejected'));
  expect(document.querySelectorAll(marker)).toHaveLength(1);

  await setToolEnabled(tool, false);
  expect(document.querySelector(badge)).toBeNull();
  expect(document.querySelector(marker)).toBeNull();
  expect(storage.listeners.size).toBe(1);
  await storage.set({ applications: jobs });
  expect(document.querySelector(badge)).toBeNull();
});

it('starts off when the owner turned it off, and starts when switched on in Tools', async () => {
  const watch = vi.spyOn(MutationObserver.prototype, 'observe');
  await storage.set({ [toolKey]: false, applications: jobs });
  mountLinkedIn();
  await vi.waitFor(() => expect(storage.get).toHaveBeenCalledWith(toolKey));
  expect(watch).not.toHaveBeenCalled();
  expect(document.querySelector(badge)).toBeNull();

  await setToolEnabled(tool, true);
  await vi.waitFor(() => expect(document.querySelector(badge)).not.toBeNull());
});

it('marks an imported job by its screen-reader-hidden company line', () => {
  document.body.innerHTML = `
    <div role="button" tabindex="0" componentkey="job-card-component-ref-303">
      <div>
        <p><span>Selected, </span><span aria-hidden="true">Product Designer</span></p>
        <p><span class="visually-hidden">Company, </span><span aria-hidden="true">Example Studio</span></p>
      </div>
    </div>
  `;
  const imported = application('303', { company: 'Example Studio', title: 'Product Designer', url: '', urlKey: '' });
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search-results/`), createLinkedInMatcher([imported]));
  expect(document.querySelector(badge)?.textContent).toBe('Possibly applied');
  expect(document.querySelector('[role="button"]')?.getAttribute('data-jobfill-linkedin-status')).toBe('possible-applied');
});

it('reads a card that only has paragraphs for its title and company', () => {
  // Shape a layout change can leave behind: no class names, no posting ID, just the text.
  document.body.innerHTML = `
    <div data-view-name="job-card">
      <div><p>Product Designer</p><p>Example Studio</p><p>Berlin</p></div>
    </div>
  `;
  const imported = application('303', { company: 'Example Studio', title: 'Product Designer', url: '', urlKey: '' });
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search-results/`), createLinkedInMatcher([imported]));
  expect(document.querySelector(`[data-view-name="job-card"] ${badge}`)?.textContent).toBe('Possibly applied');
});

it('follows a card whose text changes without its element or URL changing', async () => {
  await storage.set({
    applications: [
      application('101', { company: 'Example Systems', title: 'Platform Engineer', url: '', urlKey: '' }),
      application('202', { company: 'Example Labs', title: 'Research Engineer', status: 'rejected', history: [] }),
    ],
  });
  // A virtualized card that carries no posting link: only its text says which job it shows.
  vi.stubGlobal('location', new URL(`${origin}/jobs/search/?currentJobId=101`));
  document.body.innerHTML = `
    <ul>
      <li>
        <div class="job-card-container">
          <div class="artdeco-entity-lockup__content">
            <h2><a class="job-card-list__title">Platform Engineer</a></h2>
            <p class="artdeco-entity-lockup__subtitle">Example Systems</p>
          </div>
        </div>
      </li>
    </ul>
  `;
  cleanups.push(mountLinkedInHighlighter());
  await setToolEnabled(tool, true);
  const card = document.querySelector('.job-card-container') as HTMLElement;
  await vi.waitFor(() => expect(card.querySelector(badge)?.textContent).toBe('Possibly applied'));

  // The same card, recycled in place to another company and role: the badge must follow the text.
  const title = card.querySelector('.job-card-list__title')!;
  const company = card.querySelector('.artdeco-entity-lockup__subtitle')!;
  title.textContent = 'Research Engineer';
  company.textContent = 'Example Labs';
  await vi.waitFor(() => expect(card.querySelector(badge)?.textContent).toBe('Possibly rejected'));

  // A role nothing in izipply matches loses the badge instead of keeping the old one.
  title.textContent = 'Site Reliability Engineer';
  company.textContent = 'Example Services';
  await vi.waitFor(() => expect(card.querySelector(badge)).toBeNull());

  // A card the list renders after the first scan still gets its badge.
  const fresh = document.createElement('li');
  fresh.innerHTML = `
    <div class="job-card-container">
      <div class="artdeco-entity-lockup__content">
        <h2><a class="job-card-list__title">Platform Engineer</a></h2>
        <p class="artdeco-entity-lockup__subtitle">Example Systems</p>
      </div>
    </div>
  `;
  document.querySelector('ul')!.append(fresh);
  await vi.waitFor(() => expect(fresh.querySelector(badge)?.textContent).toBe('Possibly applied'));
});

it('uses the active URL for detail headers without a posting link', () => {
  document.body.innerHTML = `
    <article data-job-id="202">
      <a class="job-card-list__title" href="/jobs/view/202">Research Engineer</a>
      <p class="job-card-container__company-name">Example Labs</p>
    </article>
    <section class="job-details-jobs-unified-top-card__container--two-pane">
      <a href="/company/example-labs"><img alt="Example Labs"></a>
      <h1>Research Engineer</h1>
      <p class="job-details-jobs-unified-top-card__company-name">Example Labs</p>
    </section>
  `;
  const highlights = createLinkedInHighlights(document);
  const match = createLinkedInMatcher([application('202', { status: 'rejected', history: [] })]);

  highlights.render(new URL(`${origin}/jobs/search/?currentJobId=202`), match);
  expect(document.querySelector(`section ${badge}`)?.textContent).toBe('Rejected');

  document.querySelector('article')?.remove();
  highlights.clear();
  highlights.render(new URL(`${origin}/jobs/view/202/`), match);
  expect(document.querySelector(`section ${badge}`)?.textContent).toBe('Rejected');
});

it('tags other roles at a company you applied to or were rejected by', () => {
  document.body.innerHTML = `
    <article data-job-id="303">
      <a class="job-card-list__title" href="/jobs/view/303">Data Engineer</a>
      <p class="job-card-container__company-name">Example Labs</p>
    </article>
    <article data-job-id="404">
      <a class="job-card-list__title" href="/jobs/view/404">Designer</a>
      <p class="job-card-container__company-name">Other Co</p>
    </article>
  `;
  const match = createLinkedInMatcher([
    application('202', { company: 'Example Labs', title: 'Research Engineer', status: 'rejected', history: [] }),
  ]);
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), match);

  const card = document.querySelector('[data-job-id="303"]');
  expect(card?.getAttribute('data-jobfill-linkedin-status')).toBe('company-rejected');
  expect(card?.querySelector(badge)?.textContent).toBe('Rejected here before');
  expect(document.querySelector(`[data-job-id="404"] ${badge}`)).toBeNull();
});

it('marks cards and the header in the 2026 search-results layout', () => {
  // Shape of linkedin.com/jobs/search-results/ in December 2026: hashed classes, IDs only in componentkey.
  document.body.innerHTML = `
    <div componentkey="job-card-component-ref-101">
      <div role="button" tabindex="0" componentkey="job-card-component-ref-101">
        <img alt="">
        <div class="text">
          <p><span>Selected, Platform Engineer (m/w/d)</span><span aria-hidden="true">Platform Engineer (m/w/d)</span></p>
          <p>Example Systems</p>
          <p>Frankfurt am Main (Hybrid)</p>
        </div>
      </div>
    </div>
    <div componentkey="job-card-component-ref-303">
      <div role="button" tabindex="0" componentkey="job-card-component-ref-303">
        <div>
          <p><span>Designer (Verified job)</span><span aria-hidden="true">Designer</span></p>
          <p>Example Labs</p>
        </div>
      </div>
    </div>
    <div class="detail">
      <a href="${origin}/company/example-systems/life/" aria-label="Company, Example Systems.">Example Systems</a>
      <div><p><a href="${origin}/jobs/view/101/?trackingId=abc">Platform Engineer (m/w/d)</a></p></div>
      <p>Frankfurt am Main, Hesse, Germany</p>
    </div>
  `;
  const match = createLinkedInMatcher([
    application('101', { company: 'Example Systems', title: 'Platform Engineer (m/w/d)' }),
    application('202', { company: 'Example Labs', title: 'Research Engineer', status: 'rejected', history: [] }),
  ]);
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search-results/?currentJobId=101`), match);

  expect(document.querySelector(`[role="button"][componentkey$="-101"] > .text > ${badge}`)?.textContent).toBe('Applied · 12 Nov');
  expect(document.querySelector(`[role="button"][componentkey$="-303"] ${badge}`)?.textContent).toBe('Rejected here before');
  expect(document.querySelector('.detail')?.getAttribute('data-jobfill-linkedin-status')).toBe('applied');
  expect(document.querySelector('.detail')?.hasAttribute('data-jobfill-linkedin-pad')).toBe(true);
  expect(document.querySelectorAll(badge)).toHaveLength(3);
});

it('links the badge to the job in izipply without selecting LinkedIn’s card', () => {
  document.body.innerHTML = `
    <div role="button" tabindex="0" componentkey="job-card-component-ref-101">
      <div><p><span aria-hidden="true">Platform Engineer</span></p><p>Example Systems</p></div>
    </div>
  `;
  const card = document.querySelector('[role="button"]');
  const selected = vi.fn();
  card?.addEventListener('click', selected);
  const match = createLinkedInMatcher([application('101', { company: 'Example Systems', title: 'Platform Engineer' })]);
  const highlights = createLinkedInHighlights(document);

  highlights.render(new URL(`${origin}/jobs/search-results/`), match, (job) => `https://jobs.example.com/jobs/${job.id}`);
  const link = card?.querySelector<HTMLAnchorElement>(`${badge} a`);
  expect(card?.querySelector(badge)?.textContent).toBe('Applied · 12 Nov · Open in izipply');
  expect(link?.href).toBe('https://jobs.example.com/jobs/101');
  expect(link?.target).toBe('_blank');
  link?.addEventListener('click', (event) => event.preventDefault());
  link?.click();
  expect(selected).not.toHaveBeenCalled();

  highlights.render(new URL(`${origin}/jobs/search-results/`), match, () => undefined);
  expect(card?.querySelector(`${badge} a`)).toBeNull();
});

it('reports cards, detail and unreadable cards from render, and counts which selectors matched', () => {
  document.body.innerHTML = `
    <article data-job-id="101">
      <a class="job-card-list__title" href="/jobs/view/101">Platform Engineer</a>
      <p class="job-card-container__company-name">Example Systems</p>
    </article>
    <article data-job-id="202"><a class="job-card-list__title" href="/jobs/view/202">Designer</a></article>
    <section class="jobs-unified-top-card"></section>
    <a href="/company/example-labs">Example Labs</a>
  `;
  const report = createLinkedInHighlights(document).render(
    new URL(`${origin}/jobs/search/`),
    createLinkedInMatcher([]),
  );
  expect(report).toEqual({ cards: 2, detail: true, unreadable: 1 });
  const zero = zeroMatchSelectors(document);
  expect(zero).not.toContain('card');
  expect(zero).not.toContain('detail');
  expect(zero).not.toContain('cardCompany');
  expect(zero).toContain('detailTitle');
});

it('finds job evidence that the card selectors did not turn into cards', () => {
  document.body.innerHTML = `
    <main>
      <div><a href="/jobs/view/303">Product Designer</a></div>
      <div componentkey="job-card-component-ref-404"><span>Research Engineer</span></div>
    </main>
  `;
  const highlights = createLinkedInHighlights(document);
  expect(highlights.render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([])))
    .toEqual({ cards: 0, detail: false, unreadable: 0 });
  expect(linkedInJobEvidence(document)).toEqual({ jobLinks: 1, jobIds: 1 });
});

function stubReadyState(value: DocumentReadyState) {
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => value });
}

async function mountOn(url: string, html: string, applications: Application[] = []) {
  vi.stubGlobal('location', new URL(url));
  document.body.innerHTML = html;
  await storage.set({ applications });
  const stop = mountLinkedInHighlighter();
  cleanups.push(stop);
  return stop;
}

it('links badges to the job on the server while sync is on, except a job still waiting to send', async () => {
  const card = (id: string) => `
    <article data-job-id="${id}">
      <a class="job-card-list__title" href="/jobs/view/${id}">Platform Engineer</a>
      <p class="job-card-container__company-name">Example Systems</p>
    </article>`;
  await storage.set({
    syncState: {
      url: 'https://jobs.example.com', token: 'token', generation: 'g', cursor: 0,
      queue: [{ kind: 'status', id: '202', status: 'applied', updatedAt: 2 }],
    },
  });
  await mountOn(`${origin}/jobs/search/`, card('101') + card('202'), [
    application('101', { company: 'Example Systems', title: 'Platform Engineer' }),
    application('202', { company: 'Example Systems', title: 'Platform Engineer' }),
  ]);
  await vi.waitFor(() => expect(document.querySelector('[data-job-id="101"] [data-jobfill-linkedin-badge] a')?.getAttribute('href'))
    .toBe('https://jobs.example.com/jobs/101'));
  expect(document.querySelector('[data-job-id="202"] [data-jobfill-linkedin-badge] a')).toBeNull();
});

const mismatchHtml = `
  <main>
    <a href="/jobs/view/303?tracking=private-page-text">Platform Engineer private-page-text</a>
  </main>
`;

it('waits for the page to settle, warns once with selector counts and no page text, and keeps a dismissed notice away', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);

  await vi.advanceTimersByTimeAsync(150);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);

  await vi.advanceTimersByTimeAsync(LINKEDIN_SETTLE_MS);
  const notice = document.querySelector('[data-jobfill-notice]');
  expect(notice?.getAttribute('role')).toBe('status');
  expect(notice?.textContent).toContain('izipply can\'t find LinkedIn\'s job cards on this page, so nothing is highlighted. LinkedIn may have changed its layout.');
  expect(notice?.querySelector('button')?.textContent).toBe('Dismiss');
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);
  expect(warn).toHaveBeenCalledTimes(1);
  const logged = JSON.stringify(warn.mock.calls[0]);
  expect(logged).toContain('"cards":0');
  expect(logged).toContain('"jobLinks":1');
  expect(logged).toContain('"zeroSelectors"');
  expect(logged).toContain('cardTitle');
  expect(logged).not.toContain('private-page-text');
  expect(logged).not.toContain('/jobs/view/303');

  (notice?.querySelector('button') as HTMLButtonElement).click();
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  document.body.append(document.createElement('div'));
  await vi.advanceTimersByTimeAsync(200);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);
  expect(warn).toHaveBeenCalledTimes(1);
});

it('clears the notice and mismatch state when a later scan finds readable cards', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.querySelector('[data-jobfill-notice]')).not.toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);

  document.body.insertAdjacentHTML('beforeend', `
    <article data-job-id="303">
      <a class="job-card-list__title" href="/jobs/view/303">Product Designer</a>
      <p class="job-card-container__company-name">Example Studio</p>
    </article>
  `);
  await vi.advanceTimersByTimeAsync(200);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
});

it('does not report an empty search result, a loading page or a non-jobs LinkedIn page', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

  await mountOn(`${origin}/jobs/search/`, '<main><p>No matching jobs found.</p></main>');
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(warn).not.toHaveBeenCalled();

  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  stubReadyState('loading');
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS + 500);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(warn).not.toHaveBeenCalled();

  for (const cleanup of cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(document, 'readyState');
  document.body.replaceChildren();
  await mountOn(`${origin}/feed/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(warn).not.toHaveBeenCalled();
});

it('waits for document load before flagging a mismatch', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stubReadyState('loading');
  const addListener = vi.spyOn(window, 'addEventListener');
  const removeListener = vi.spyOn(window, 'removeEventListener');
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);

  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  const onLoad = addListener.mock.calls.find(([type]) => type === 'load')?.[1];
  expect(onLoad).toBeTypeOf('function');
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();

  stubReadyState('complete');
  window.dispatchEvent(new Event('load'));
  expect(removeListener).toHaveBeenCalledWith('load', onLoad);
  await vi.advanceTimersByTimeAsync(200);
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);
  expect(document.querySelector('[data-jobfill-notice]')).not.toBeNull();
});

it('flags cards when more than half cannot be read, but not when only half are unreadable', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const card = (id: string, readable: boolean) => readable
    ? `<article data-job-id="${id}"><a class="job-card-list__title" href="/jobs/view/${id}">Role ${id}</a><p class="job-card-container__company-name">Company ${id}</p></article>`
    : `<article data-view-name="job-card"></article>`;
  await mountOn(`${origin}/jobs/search/`, card('1', true) + card('2', false) + card('3', false));
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);

  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  await mountOn(`${origin}/jobs/search/`, card('1', true) + card('2', true) + card('3', false));
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
});

it('resets the settle timer on route change and releases timers and listeners when leaving jobs or switching off', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const navigation = new EventTarget();
  Object.defineProperty(window, 'navigation', { configurable: true, value: navigation });
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
  await mountOn(`${origin}/jobs/search/?currentJobId=1`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150);

  vi.stubGlobal('location', new URL(`${origin}/jobs/search/?currentJobId=2`));
  navigation.dispatchEvent(new Event('currententrychange'));
  await vi.advanceTimersByTimeAsync(150);
  // The old route's timer would have fired at 5 s; the new route has its own five-second window.
  await vi.advanceTimersByTimeAsync(4_000);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);

  const addListener = vi.spyOn(window, 'addEventListener');
  const removeListener = vi.spyOn(window, 'removeEventListener');
  stubReadyState('loading');
  for (const cleanup of cleanups.splice(0)) cleanup();
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  const onLoad = addListener.mock.calls.find(([type]) => type === 'load')?.[1];
  expect(onLoad).toBeTypeOf('function');
  expect(removeListener).not.toHaveBeenCalledWith('load', onLoad);

  vi.stubGlobal('location', new URL(`${origin}/jobs/view/303/`));
  navigation.dispatchEvent(new Event('currententrychange'));
  expect(removeListener).toHaveBeenCalledWith('load', onLoad);
  expect(disconnect).toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(200);
  vi.stubGlobal('location', new URL(`${origin}/feed/`));
  navigation.dispatchEvent(new Event('currententrychange'));
  expect(vi.getTimerCount()).toBe(0);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(storage.listeners.size).toBe(1);

  for (const cleanup of cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(document, 'readyState');
  document.body.replaceChildren();
  await mountOn(`${origin}/jobs/search/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(true);
  await setToolEnabled(tool, false);
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
  expect(storage.listeners.size).toBe(1);
  expect(disconnect).toHaveBeenCalled();
});

it('releases the notice, timers and listeners on unload', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stubReadyState('loading');
  const addListener = vi.spyOn(window, 'addEventListener');
  const removeListener = vi.spyOn(window, 'removeEventListener');
  const navigation = new EventTarget();
  Object.defineProperty(window, 'navigation', { configurable: true, value: navigation });
  const navRemove = vi.spyOn(navigation, 'removeEventListener');
  const stop = await mountOn(`${origin}/jobs/search/`, mismatchHtml);
  await vi.advanceTimersByTimeAsync(150 + LINKEDIN_SETTLE_MS);
  const onLoad = addListener.mock.calls.find(([type]) => type === 'load')?.[1];
  expect(onLoad).toBeTypeOf('function');

  stop();
  expect(removeListener).toHaveBeenCalledWith('load', onLoad);
  expect(navRemove).toHaveBeenCalledWith('currententrychange', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
  expect(storage.listeners.size).toBe(0);
  expect(document.querySelector('[data-jobfill-notice]')).toBeNull();
  expect(document.documentElement.hasAttribute(LINKEDIN_MISMATCH_ATTRIBUTE)).toBe(false);
});
