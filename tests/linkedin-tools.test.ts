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
  // The highlighter is off until the owner turns it on.
  storage.values.set(toolKey, true);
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
  beforeEach(() => { storage.values.delete(toolKey); });

  it('leaves LinkedIn’s page as it is until the owner turns the highlighter on', async () => {
    for (const entry of Object.values(TOOLS)) expect(await getToolEnabled(entry)).toBe(false);
    await storage.set({ applications: jobs });
    mountLinkedIn();
    const before = document.documentElement.outerHTML;
    await vi.waitFor(() => expect(storage.get).toHaveBeenCalledWith(toolKey));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(document.documentElement.outerHTML).toBe(before);
    await setToolEnabled(tool, true);
    await vi.waitFor(() => expect(document.querySelectorAll(badge)).toHaveLength(4));
  });

  it('keeps the highlighter off when the owner turned it off, persists explicit values, and falls back on invalid values', async () => {
    await setToolEnabled(tool, false);
    expect(storage.values.get(toolKey)).toBe(false);
    expect(await getToolEnabled(tool)).toBe(false);
    await setToolEnabled(tool, true);
    expect(storage.values.get(toolKey)).toBe(true);
    expect(await getToolEnabled(tool)).toBe(true);
    await storage.set({ [toolKey]: 'true' });
    expect(await getToolEnabled(tool)).toBe(false);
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
    expect(changed.mock.calls).toEqual([[true], [false]]);
    stop();
    await setToolEnabled(tool, true);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

function application(id: string, fields: Partial<Application>): Application {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime();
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

it('decorates current and recycled cards and the header when switched on, then removes all marks when switched off', async () => {
  await storage.set({ applications: jobs });
  mountLinkedIn();
  await vi.waitFor(() => expect(storage.get).toHaveBeenCalledWith(toolKey));
  await vi.waitFor(() => {
    const labels = Array.from(document.querySelectorAll(badge), (node) => node.textContent);
    expect(labels).toEqual(['Offer · Applied today', 'Rejected', 'Possibly applied today', 'Offer · Applied today']);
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
  expect(document.querySelector(badge)?.textContent).toBe('Possibly applied today');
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
  expect(document.querySelector(`[data-view-name="job-card"] ${badge}`)?.textContent).toBe('Possibly applied today');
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
  await vi.waitFor(() => expect(card.querySelector(badge)?.textContent).toBe('Possibly applied today'));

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
  await vi.waitFor(() => expect(fresh.querySelector(badge)?.textContent).toBe('Possibly applied today'));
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
  expect(card?.querySelector(badge)?.textContent).toBe('Other role rejected');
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

  expect(document.querySelector(`[role="button"][componentkey$="-101"] > .text > ${badge}`)?.textContent).toBe('Applied today');
  expect(document.querySelector(`[role="button"][componentkey$="-303"] ${badge}`)?.textContent).toBe('Other role rejected');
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
  expect(card?.querySelector(badge)?.textContent).toBe('Applied today · Open in izipply');
  expect(link?.href).toBe('https://jobs.example.com/jobs/101');
  expect(link?.target).toBe('_blank');
  link?.addEventListener('click', (event) => event.preventDefault());
  link?.click();
  expect(selected).not.toHaveBeenCalled();

  highlights.render(new URL(`${origin}/jobs/search-results/`), match, () => undefined);
  expect(card?.querySelector(`${badge} a`)).toBeNull();
});

const FIXED_NOW = new Date(2026, 11, 18, 12).getTime();
const fixedDay = (offset: number, hour = 12) => new Date(2026, 11, 18 + offset, hour).getTime();

function jobCard(id: number, title: string, company: string) {
  return `
    <article data-job-id="${id}">
      <a class="job-card-list__title" href="/jobs/view/${id}">${title}</a>
      <p class="job-card-container__company-name">${company}</p>
    </article>
  `;
}

function cardEl(id: number) {
  return document.querySelector(`[data-job-id="${id}"]`);
}

it('separates this posting’s status from possible and other-role company matches', () => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  const cases = [
    { status: 'applied' as const, bucket: 'applied', exact: 'Applied', name: 'Possibly applied', company: 'Applied to another role' },
    { status: 'offer' as const, bucket: 'offer', exact: 'Offer', name: 'Possible offer', company: 'Offer for another role' },
    { status: 'rejected' as const, bucket: 'rejected', exact: 'Rejected', name: 'Possibly rejected', company: 'Other role rejected' },
  ];
  for (const entry of cases) {
    document.body.innerHTML = jobCard(101, 'Platform Engineer', 'Example Systems');
    const exactJob = application('101', {
      company: 'Example Systems', title: 'Platform Engineer', status: entry.status, history: [],
    });
    createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([exactJob]));
    expect(cardEl(101)?.getAttribute('data-jobfill-linkedin-status')).toBe(entry.bucket);
    expect(cardEl(101)?.querySelector(badge)?.textContent).toBe(entry.exact);
    expect(cardEl(101)?.querySelector(`${badge} time`)).toBeNull();

    document.body.innerHTML = jobCard(303, 'Product Designer', 'Example Studio');
    const nameJob = application('303', {
      company: 'Example Studio', title: 'Product Designer', status: entry.status, url: '', urlKey: '', history: [],
    });
    createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([nameJob]));
    expect(cardEl(303)?.getAttribute('data-jobfill-linkedin-status')).toBe(`possible-${entry.bucket}`);
    expect(cardEl(303)?.querySelector(badge)?.textContent).toBe(entry.name);

    document.body.innerHTML = jobCard(404, 'Data Engineer', 'Example Labs');
    const companyJob = application('202', {
      company: 'Example Labs', title: 'Research Engineer', status: entry.status, history: [],
    });
    createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([companyJob]));
    expect(cardEl(404)?.getAttribute('data-jobfill-linkedin-status')).toBe(`company-${entry.bucket}`);
    expect(cardEl(404)?.querySelector(badge)?.textContent).toBe(entry.company);
  }
});

it('shows relative applied dates with full dates on hover, for exact, possible and company matches', () => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  document.body.innerHTML = [
    jobCard(101, 'Today Role', 'Co One'),
    jobCard(102, 'One Day Role', 'Co Two'),
    jobCard(103, 'Five Days Role', 'Co Three'),
    jobCard(104, 'Interview Role', 'Co Four'),
    jobCard(105, 'Imported Role', 'Co Five'),
    jobCard(106, 'Company Role', 'Co Six'),
    jobCard(107, 'Future Role', 'Co Seven'),
    jobCard(108, 'Missing Role', 'Co Eight'),
    jobCard(109, 'Invalid Role', 'Co Nine'),
    jobCard(110, 'History Role', 'Co Ten'),
  ].join('');
  const jobs = [
    // appliedAt wins over the history entry; the history entry is also a day ago to keep the two apart.
    application('101', { company: 'Co One', title: 'Today Role', appliedAt: fixedDay(0), history: [{ status: 'applied', at: fixedDay(-5) }] }),
    application('102', { company: 'Co Two', title: 'One Day Role', appliedAt: fixedDay(-1), history: [{ status: 'applied', at: fixedDay(-1) }] }),
    application('103', { company: 'Co Three', title: 'Five Days Role', appliedAt: fixedDay(-5), history: [{ status: 'applied', at: fixedDay(-5) }] }),
    application('104', { company: 'Co Four', title: 'Interview Role', status: 'interviewing', appliedAt: fixedDay(-5), history: [{ status: 'applied', at: fixedDay(-5) }] }),
    application('105', { company: 'Co Five', title: 'Imported Role', url: '', urlKey: '', appliedAt: fixedDay(-1), history: [{ status: 'applied', at: fixedDay(-1) }] }),
    application('206', { company: 'Co Six', title: 'Different Role', appliedAt: fixedDay(-5), history: [{ status: 'applied', at: fixedDay(-5) }] }),
    application('107', { company: 'Co Seven', title: 'Future Role', appliedAt: fixedDay(2), history: [{ status: 'applied', at: fixedDay(2) }] }),
    application('108', { company: 'Co Eight', title: 'Missing Role', history: [] }),
    application('109', { company: 'Co Nine', title: 'Invalid Role', appliedAt: Number.NaN, history: [{ status: 'applied', at: Number.NaN }] }),
    application('110', { company: 'Co Ten', title: 'History Role', history: [{ status: 'applied', at: fixedDay(-9) }, { status: 'applied', at: fixedDay(-5) }] }),
  ];
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher(jobs));

  expect(cardEl(101)?.getAttribute('data-jobfill-linkedin-status')).toBe('applied');
  expect(cardEl(101)?.querySelector(badge)?.textContent).toBe('Applied today');
  const today = cardEl(101)?.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(today?.textContent).toBe('today');
  expect(today?.dateTime).toBe('2026-12-18');
  expect(today?.title).toBe('18 Dec 2026');

  expect(cardEl(102)?.querySelector(badge)?.textContent).toBe('Applied 1 day ago');
  const oneDay = cardEl(102)?.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(oneDay?.textContent).toBe('1 day ago');
  expect(oneDay?.dateTime).toBe('2026-12-17');
  expect(oneDay?.title).toBe('17 Dec 2026');

  expect(cardEl(103)?.querySelector(badge)?.textContent).toBe('Applied 5 days ago');
  const fiveDays = cardEl(103)?.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(fiveDays?.textContent).toBe('5 days ago');
  expect(fiveDays?.dateTime).toBe('2026-12-13');
  expect(fiveDays?.title).toBe('13 Dec 2026');

  expect(cardEl(104)?.getAttribute('data-jobfill-linkedin-status')).toBe('applied');
  expect(cardEl(104)?.querySelector(badge)?.textContent).toBe('Applied 5 days ago');

  expect(cardEl(105)?.getAttribute('data-jobfill-linkedin-status')).toBe('possible-applied');
  expect(cardEl(105)?.querySelector(badge)?.textContent).toBe('Possibly applied 1 day ago');
  expect(cardEl(105)?.querySelector<HTMLTimeElement>(`${badge} time`)?.dateTime).toBe('2026-12-17');

  expect(cardEl(106)?.getAttribute('data-jobfill-linkedin-status')).toBe('company-applied');
  expect(cardEl(106)?.querySelector(badge)?.textContent).toBe('Applied to another role 5 days ago');

  expect(cardEl(107)?.querySelector(badge)?.textContent).toBe('Applied 20 Dec 2026');
  const future = cardEl(107)?.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(future?.textContent).toBe('20 Dec 2026');
  expect(future?.dateTime).toBe('2026-12-20');
  expect(future?.title).toBe('20 Dec 2026');

  expect(cardEl(108)?.querySelector(badge)?.textContent).toBe('Applied');
  expect(cardEl(108)?.querySelector(`${badge} time`)).toBeNull();
  expect(cardEl(109)?.querySelector(badge)?.textContent).toBe('Applied');
  expect(cardEl(109)?.querySelector(`${badge} time`)).toBeNull();

  expect(cardEl(110)?.querySelector(badge)?.textContent).toBe('Applied 5 days ago');
  expect(cardEl(110)?.querySelector<HTMLTimeElement>(`${badge} time`)?.dateTime).toBe('2026-12-13');
});

it('shows rejected and offer dates with their applied dates and wraps all match kinds', () => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  document.body.innerHTML = [
    jobCard(201, 'Rejected Role', 'Co A'),
    jobCard(202, 'Offer Role', 'Co B'),
    jobCard(203, 'Company Rejected Role', 'Co C'),
    jobCard(204, 'Company Offer Role', 'Co D'),
    jobCard(205, 'Possible Rejected Role', 'Co E'),
    jobCard(206, 'Possible Offer Role', 'Co F'),
    jobCard(207, 'Rejected Only Role', 'Co G'),
    jobCard(208, 'Offer Applied Only Role', 'Co H'),
    jobCard(209, 'Rejected None Role', 'Co I'),
    jobCard(210, 'Offer None Role', 'Co J'),
    jobCard(211, 'Rejected Applied Only Role', 'Co K'),
  ].join('');
  const jobs = [
    application('201', {
      company: 'Co A', title: 'Rejected Role', status: 'rejected', appliedAt: fixedDay(-8),
      history: [
        { status: 'applied', at: fixedDay(-8) },
        { status: 'rejected', at: fixedDay(-5) },
        { status: 'rejected', at: fixedDay(-2) },
      ],
    }),
    application('202', {
      company: 'Co B', title: 'Offer Role', status: 'offer', appliedAt: fixedDay(-10),
      history: [
        { status: 'applied', at: fixedDay(-10) },
        { status: 'offer', at: fixedDay(-4) },
        { status: 'offer', at: fixedDay(-1) },
      ],
    }),
    application('303', {
      company: 'Co C', title: 'Original Rejected Role', status: 'rejected', appliedAt: fixedDay(-8),
      history: [{ status: 'applied', at: fixedDay(-8) }, { status: 'rejected', at: fixedDay(-2) }],
    }),
    application('304', {
      company: 'Co D', title: 'Original Offer Role', status: 'offer', appliedAt: fixedDay(-10),
      history: [{ status: 'applied', at: fixedDay(-10) }, { status: 'offer', at: fixedDay(-1) }],
    }),
    application('305', {
      company: 'Co E', title: 'Possible Rejected Role', status: 'rejected', url: '', urlKey: '', appliedAt: fixedDay(-8),
      history: [{ status: 'applied', at: fixedDay(-8) }, { status: 'rejected', at: fixedDay(-2) }],
    }),
    application('306', {
      company: 'Co F', title: 'Possible Offer Role', status: 'offer', url: '', urlKey: '', appliedAt: fixedDay(-10),
      history: [{ status: 'applied', at: fixedDay(-10) }, { status: 'offer', at: fixedDay(-1) }],
    }),
    application('207', {
      company: 'Co G', title: 'Rejected Only Role', status: 'rejected',
      history: [{ status: 'rejected', at: fixedDay(-2) }],
    }),
    application('208', {
      company: 'Co H', title: 'Offer Applied Only Role', status: 'offer',
      history: [{ status: 'applied', at: fixedDay(-10) }],
    }),
    application('209', { company: 'Co I', title: 'Rejected None Role', status: 'rejected', history: [] }),
    application('210', { company: 'Co J', title: 'Offer None Role', status: 'offer', history: [] }),
    application('211', {
      company: 'Co K', title: 'Rejected Applied Only Role', status: 'rejected', appliedAt: fixedDay(-8),
      history: [{ status: 'rejected', at: fixedDay(-2) }],
    }),
  ];
  createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher(jobs));

  expect(cardEl(201)?.getAttribute('data-jobfill-linkedin-status')).toBe('rejected');
  expect(cardEl(201)?.querySelector(badge)?.textContent).toBe('Rejected 2 days ago · Applied 8 days ago');
  const rejectedTimes = Array.from(cardEl(201)?.querySelectorAll<HTMLTimeElement>(`${badge} time`) ?? []);
  expect(rejectedTimes.map((time) => [time.textContent, time.dateTime, time.title])).toEqual([
    ['2 days ago', '2026-12-16', '16 Dec 2026'],
    ['8 days ago', '2026-12-10', '10 Dec 2026'],
  ]);

  expect(cardEl(202)?.getAttribute('data-jobfill-linkedin-status')).toBe('offer');
  expect(cardEl(202)?.querySelector(badge)?.textContent).toBe('Offer 1 day ago · Applied 10 days ago');
  const offerTimes = Array.from(cardEl(202)?.querySelectorAll<HTMLTimeElement>(`${badge} time`) ?? []);
  expect(offerTimes.map((time) => [time.textContent, time.dateTime, time.title])).toEqual([
    ['1 day ago', '2026-12-17', '17 Dec 2026'],
    ['10 days ago', '2026-12-08', '8 Dec 2026'],
  ]);

  expect(cardEl(203)?.getAttribute('data-jobfill-linkedin-status')).toBe('company-rejected');
  expect(cardEl(203)?.querySelector(badge)?.textContent).toBe('Other role rejected 2 days ago · Applied 8 days ago');
  expect(cardEl(204)?.getAttribute('data-jobfill-linkedin-status')).toBe('company-offer');
  expect(cardEl(204)?.querySelector(badge)?.textContent).toBe('Offer for another role 1 day ago · Applied 10 days ago');
  expect(cardEl(205)?.getAttribute('data-jobfill-linkedin-status')).toBe('possible-rejected');
  expect(cardEl(205)?.querySelector(badge)?.textContent).toBe('Possibly rejected 2 days ago · Applied 8 days ago');
  expect(cardEl(206)?.getAttribute('data-jobfill-linkedin-status')).toBe('possible-offer');
  expect(cardEl(206)?.querySelector(badge)?.textContent).toBe('Possible offer 1 day ago · Applied 10 days ago');

  expect(cardEl(207)?.querySelector(badge)?.textContent).toBe('Rejected 2 days ago');
  expect(cardEl(207)?.querySelectorAll(`${badge} time`)).toHaveLength(1);
  expect(cardEl(208)?.querySelector(badge)?.textContent).toBe('Offer · Applied 10 days ago');
  expect(cardEl(208)?.querySelectorAll(`${badge} time`)).toHaveLength(1);
  expect(cardEl(209)?.querySelector(badge)?.textContent).toBe('Rejected');
  expect(cardEl(209)?.querySelector(`${badge} time`)).toBeNull();
  expect(cardEl(210)?.querySelector(badge)?.textContent).toBe('Offer');
  expect(cardEl(210)?.querySelector(`${badge} time`)).toBeNull();
  expect(cardEl(211)?.querySelector(badge)?.textContent).toBe('Rejected 2 days ago · Applied 8 days ago');
  expect(cardEl(211)?.querySelectorAll(`${badge} time`)).toHaveLength(2);
});

  it('shows an undated rejected or offer status without an outcome date, keeping the applied date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    document.body.innerHTML = [
      jobCard(221, 'Rejected Role', 'Co A'),
      jobCard(222, 'Offer Role', 'Co B'),
      jobCard(223, 'Other Role', 'Co C'),
      jobCard(224, 'Another Role', 'Co D'),
      jobCard(225, 'Fallback Rejected Role', 'Co E'),
    ].join('');
    const jobs = [
      application('221', {
        company: 'Co A', title: 'Rejected Role', status: 'rejected', appliedAt: fixedDay(-8),
        history: [
          { status: 'applied', at: fixedDay(-8) },
          { status: 'rejected', at: fixedDay(-10), undated: true },
        ],
      }),
      application('222', {
        company: 'Co B', title: 'Offer Role', status: 'offer', appliedAt: fixedDay(-10),
        history: [
          { status: 'applied', at: fixedDay(-10) },
          { status: 'offer', at: fixedDay(-11), undated: true },
        ],
      }),
      application('203', {
        company: 'Co C', title: 'Original Rejected Role', status: 'rejected', appliedAt: fixedDay(-242),
        history: [
          { status: 'applied', at: fixedDay(-242) },
          { status: 'rejected', at: fixedDay(-10), undated: true },
        ],
      }),
      application('204', {
        company: 'Co D', title: 'Original Offer Role', status: 'offer', appliedAt: fixedDay(-10),
        history: [
          { status: 'applied', at: fixedDay(-10) },
          { status: 'offer', at: fixedDay(-1), undated: true },
        ],
      }),
      application('225', {
        company: 'Co E', title: 'Fallback Rejected Role', status: 'rejected', appliedAt: fixedDay(-8),
        history: [
          { status: 'applied', at: fixedDay(-8) },
          { status: 'rejected', at: fixedDay(-5) },
          { status: 'rejected', at: fixedDay(-2), undated: true },
        ],
      }),
    ];
    createLinkedInHighlights(document).render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher(jobs));

    expect(cardEl(221)?.querySelector(badge)?.textContent).toBe('Rejected · Applied 8 days ago');
    expect(cardEl(222)?.querySelector(badge)?.textContent).toBe('Offer · Applied 10 days ago');
    expect(cardEl(223)?.getAttribute('data-jobfill-linkedin-status')).toBe('company-rejected');
    expect(cardEl(223)?.querySelector(badge)?.textContent).toBe('Other role rejected · Applied 242 days ago');
    expect(cardEl(224)?.getAttribute('data-jobfill-linkedin-status')).toBe('company-offer');
    expect(cardEl(224)?.querySelector(badge)?.textContent).toBe('Offer for another role · Applied 10 days ago');
    expect(cardEl(225)?.querySelector(badge)?.textContent).toBe('Rejected 5 days ago · Applied 8 days ago');
    expect(cardEl(221)?.querySelectorAll(`${badge} time`)).toHaveLength(1);
    expect(cardEl(223)?.querySelectorAll(`${badge} time`)).toHaveLength(1);
  });

it('keeps card clicks working on time elements while the link stops propagation, and updates dates on rerender', () => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  document.body.innerHTML = jobCard(101, 'Platform Engineer', 'Example Systems');
  const card = cardEl(101)!;
  const selected = vi.fn();
  card.addEventListener('click', selected);
  let job = application('101', {
    company: 'Example Systems', title: 'Platform Engineer', appliedAt: fixedDay(-1),
    history: [{ status: 'applied', at: fixedDay(-1) }],
  });
  const highlights = createLinkedInHighlights(document);
  const linkOf = (tracked: { id: string }) => `https://jobs.example.com/jobs/${tracked.id}`;

  highlights.render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([job]), linkOf);
  const first = card.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(first?.textContent).toBe('1 day ago');
  expect(first?.title).toBe('17 Dec 2026');
  expect(first?.dateTime).toBe('2026-12-17');

  first?.click();
  expect(selected).toHaveBeenCalledTimes(1);
  const link = card.querySelector<HTMLAnchorElement>(`${badge} a`);
  link?.addEventListener('click', (event) => event.preventDefault());
  link?.click();
  expect(selected).toHaveBeenCalledTimes(1);

  job = application('101', {
    company: 'Example Systems', title: 'Platform Engineer', appliedAt: fixedDay(0),
    history: [{ status: 'applied', at: fixedDay(0) }],
  });
  highlights.render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([job]), linkOf);
  const updated = card.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(updated?.textContent).toBe('today');
  expect(updated?.title).toBe('18 Dec 2026');
  expect(updated?.dateTime).toBe('2026-12-18');
  expect(card.querySelector(badge)?.textContent).toBe('Applied today · Open in izipply');

  // Crossing midnight changes the relative label even though the job itself did not change.
  vi.setSystemTime(new Date(2026, 11, 19, 12).getTime());
  highlights.render(new URL(`${origin}/jobs/search/`), createLinkedInMatcher([job]), linkOf);
  const rolled = card.querySelector<HTMLTimeElement>(`${badge} time`);
  expect(rolled?.textContent).toBe('1 day ago');
  expect(rolled?.title).toBe('18 Dec 2026');
  expect(rolled?.dateTime).toBe('2026-12-18');
});

it('styles company matches neutrally and keeps exact and possible matches distinct', () => {
  const css = readFileSync(join(__dirname, '..', 'src', 'content', 'linkedin-highlights.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  expect(css).toMatch(/\[data-jobfill-linkedin-status="applied"\],\s*\[data-jobfill-linkedin-status="possible-applied"\]\s*\{\s*--jobfill-linkedin-color: #5c9dfa;/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status="offer"\],\s*\[data-jobfill-linkedin-status="possible-offer"\]\s*\{\s*--jobfill-linkedin-color: #60b46f;/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status="rejected"\],\s*\[data-jobfill-linkedin-status="possible-rejected"\]\s*\{\s*--jobfill-linkedin-color: #f2727f;/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status="applied"\],\s*\[data-jobfill-linkedin-status="offer"\],\s*\[data-jobfill-linkedin-status="rejected"\]\s*\{\s*background-image: linear-gradient\(/);
  expect(css).not.toMatch(/\[data-jobfill-linkedin-status\^="(?:possible|company)-"\][^{]*\{[^}]*background-image/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status\^="possible-"\]\s*\{\s*box-shadow: inset 4px 0 0 color-mix\(in srgb, var\(--jobfill-linkedin-color\) 45%, transparent\);\s*\}/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status\^="company-"\]\s*\{\s*--jobfill-linkedin-color: #8f8e94;\s*box-shadow: inset 3px 0 0 color-mix\(in srgb, var\(--jobfill-linkedin-color\) 40%, transparent\);\s*\}/);
  expect(css).toMatch(/\[data-jobfill-linkedin-badge\]\s*\{[^}]*display: block;[^}]*font-weight: 600;/);
  expect(css).toMatch(/\[data-jobfill-linkedin-badge\] time\s*\{\s*pointer-events: auto;\s*\}/);
  expect(css).toMatch(/\[data-jobfill-linkedin-badge\]::before\s*\{[^}]*margin-inline-end: 6px;[^}]*background-color: var\(--jobfill-linkedin-color\);/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status\^="company-"\] \[data-jobfill-linkedin-badge\]\s*\{\s*font-weight: 500;\s*\}/);
  expect(css).toMatch(/\[data-jobfill-linkedin-status\^="company-"\] \[data-jobfill-linkedin-badge\]::before\s*\{[^}]*background-color: transparent;[^}]*box-shadow: inset 0 0 0 1\.5px var\(--jobfill-linkedin-color\);/);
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
