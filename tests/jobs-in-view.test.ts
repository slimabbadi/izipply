import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchJobsPage } from '../src/content/jobs-in-view';
import type { JobsMessage, JobsPortMessage, PlacesMessage } from '../src/content/jobs-in-view';
import { extractJob } from '../src/lib/job';
import { jobRows, pickedJob, postingUrl } from '../src/lib/jobs-in-view';
import { LINKEDIN_HOST } from '../src/lib/linkedin-match';
import type { Application, Status } from '../src/lib/types';

const origin = `https://www.${LINKEDIN_HOST}`;
const fixture = readFileSync(join(__dirname, 'fixtures', 'linkedin-jobs.html'), 'utf8');
const now = new Date(2026, 11, 22, 12);
const ago = (days: number) => new Date(2026, 11, 22 - days, 12).getTime();
let stop: (() => void) | undefined;
let follow: ((on: boolean) => void) | undefined;
let open: ((id: string) => void) | undefined;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function watch(path = '/jobs/search/') {
  vi.stubGlobal('location', new URL(`${origin}${path}`));
  document.body.innerHTML = new DOMParser().parseFromString(fixture, 'text/html').body.innerHTML;
  const messages: JobsMessage[] = [];
  const events: JobsPortMessage[] = [];
  const places: PlacesMessage[] = [];
  const before = document.documentElement.outerHTML;
  ({ stop, follow, open } = watchJobsPage((message) => {
    if (message.type === 'jobs') messages.push(message);
    else if (message.type === 'places') places.push(message);
    else events.push(message);
  }));
  return { messages, events, places, before };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 160));

describe('reading a results page', () => {
  it('lists every card in page order, without the open posting, by title when the company can’t be read, and leaves the page exactly as it was', async () => {
    const { messages, before } = watch('/jobs/search/?currentJobId=101');
    await settle();
    expect(messages).toEqual([{
      type: 'jobs',
      results: true,
      unread: 0,
      jobs: [
        { id: '101', title: 'Platform Engineer', company: 'Example Systems' },
        { id: '202', title: 'Research Engineer', company: 'Example Labs' },
        { id: '303', title: 'Product Designer', company: 'Example Studio' },
        { id: '404', title: 'Software Engineer', company: '' },
        { id: '505', title: 'Site Reliability Engineer', company: '' },
      ],
    }]);
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('keeps a card LinkedIn emptied after scrolling, counts ones not loaded yet, and drops ones that left', async () => {
    const { messages } = watch();
    document.querySelector('[data-job-id="303"]')!.replaceChildren();
    document.querySelector('ul')!.insertAdjacentHTML('beforeend', '<li data-job-id="606"></li>');
    document.querySelector('[data-job-id="404"]')!.remove();
    await settle();
    const last = messages.at(-1)!;
    expect(last.jobs.map((job) => job.id)).toEqual(['101', '202', '303', '505']);
    expect(last.jobs[2]).toEqual({ id: '303', title: 'Product Designer', company: 'Example Studio' });
    expect(last.unread).toBe(1);
  });

  it('still knows an emptied card after the panel connects again', async () => {
    const seen = new Map();
    watch();
    stop!();
    watchJobsPage(() => {}, seen).stop();
    document.querySelector('[data-job-id="303"]')!.replaceChildren();
    const again: JobsMessage[] = [];
    ({ stop } = watchJobsPage((message) => { if (message.type === 'jobs') again.push(message); }, seen));
    expect(again[0]!.unread).toBe(0);
    expect(again[0]!.jobs[2]!.title).toBe('Product Designer');
  });

  it('counts a posting shown twice once', async () => {
    const { messages } = watch();
    document.querySelector('ul')!.append(document.querySelector('[data-job-id="303"]')!.cloneNode(true));
    await settle();
    expect(messages).toHaveLength(1);
  });

  it('stops reading once the panel is gone', async () => {
    const { messages } = watch();
    stop!();
    document.querySelector('[data-job-id="404"]')!.remove();
    await settle();
    expect(messages).toHaveLength(1);
  });

  it('lists nothing on a posting’s own page, where the cards are suggestions', () => {
    expect(watch('/jobs/view/101/').messages).toEqual([{ type: 'jobs', results: false, jobs: [], unread: 0 }]);
  });

  it('reports a click on a card, but not on its own buttons or the open posting', () => {
    const { events } = watch();
    const card = document.querySelector('[data-job-id="303"]')!;
    card.insertAdjacentHTML('beforeend', '<button type="button">Dismiss</button>');
    events.length = 0;
    card.querySelector('button')!.click();
    document.querySelector<HTMLElement>('article p')!.click();
    expect(events).toEqual([]);
    card.querySelector('p')!.click();
    expect(events).toEqual([{ type: 'picked', id: '303' }]);
    stop!();
    card.querySelector('p')!.click();
    expect(events).toHaveLength(1);
  });

  it('says when the open posting changes, and once more when the page has settled', async () => {
    const { events } = watch('/jobs/search/?currentJobId=101');
    await new Promise((resolve) => setTimeout(resolve, 700));
    events.length = 0;
    vi.stubGlobal('location', new URL(`${origin}/jobs/search/?currentJobId=202`));
    document.querySelector('article h1 a')!.textContent = 'Research Engineer';
    await settle();
    expect(events).toEqual([{ type: 'posting' }]);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(events).toHaveLength(2);
    document.querySelector('[data-job-id="404"]')!.remove();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(events).toHaveLength(2);
  });

  it('empties the list when the tab moves to a page that is not about jobs', async () => {
    const { messages } = watch();
    vi.stubGlobal('location', new URL(`${origin}/feed/`));
    document.body.append(document.createElement('p'));
    await settle();
    expect(messages.at(-1)).toEqual({ type: 'jobs', results: false, jobs: [], unread: 0 });
  });
});

function application(id: string, status: Status, fields: Partial<Application> = {}): Application {
  return {
    id: `app-${id}`, company: 'Example Systems', title: 'Platform Engineer', location: '', url: `${origin}/jobs/view/${id}`,
    urlKey: '', source: 'LinkedIn', status, notes: '', createdAt: ago(9), updatedAt: ago(3), appliedAt: ago(9),
    history: [{ status: 'applied', at: ago(9) }, { status, at: ago(3) }], ...fields,
  };
}

describe('following the cards', () => {
  /** Lays the cards out 100px apart in a column from 200px to 500px, scrolled by `scrolled`. */
  function layOut(scrolled: () => number) {
    const list = document.querySelector('ul')!;
    list.style.overflowY = 'auto';
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === list) return new DOMRect(0, 200, 400, 300);
      const index = [...list.children].indexOf(this);
      return index < 0 ? new DOMRect() : new DOMRect(0, 200 + index * 100 - scrolled(), 400, 100);
    });
    return list;
  }
  const frame = () => new Promise((resolve) => setTimeout(resolve, 40));

  it('says where the visible cards are only while asked to, as they scroll, without writing to the page', async () => {
    const { places } = watch();
    let scrolled = 0;
    const list = layOut(() => scrolled);
    const before = document.documentElement.outerHTML;
    list.dispatchEvent(new Event('scroll'));
    await frame();
    expect(places).toEqual([]);

    follow!(true);
    await frame();
    expect(places).toEqual([{
      type: 'places', height: innerHeight, ratio: devicePixelRatio, clip: [200, 500], light: true,
      places: [['101', 200, 100], ['202', 300, 100], ['303', 400, 100]],
    }]);

    scrolled = 130;
    list.dispatchEvent(new Event('scroll'));
    list.dispatchEvent(new Event('scroll'));
    await frame();
    expect(places).toHaveLength(2);
    expect(places[1]!.places.map(([key, top]) => [key, top])).toEqual([['202', 170], ['303', 270], ['404', 370], ['505', 470]]);

    follow!(false);
    scrolled = 0;
    list.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(places).toHaveLength(2);
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('stops following when the panel closes', async () => {
    const { places } = watch();
    const list = layOut(() => 0);
    follow!(true);
    stop!();
    list.dispatchEvent(new Event('scroll'));
    await frame();
    expect(places).toEqual([]);
  });

  it.each([
    ['rgb(27, 31, 35)', false],
    ['rgb(255, 255, 255)', true],
    ['rgba(0, 0, 0, 0.08)', true],
  ])('reads the ground behind the cards: %s', async (color, light) => {
    const { places } = watch();
    layOut(() => 0).parentElement!.style.backgroundColor = color;
    follow!(true);
    await frame();
    expect(places.at(-1)!.light).toBe(light);
  });
});

describe('opening a job clicked in the panel', () => {
  const scrolledTo: string[] = [];
  const clicked: string[] = [];
  beforeEach(() => {
    scrolledTo.length = clicked.length = 0;
    Element.prototype.scrollIntoView = function (this: Element) { scrolledTo.push(this.querySelector('a')?.textContent ?? this.outerHTML); };
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
  /** Records what the page's own click handler sees, as LinkedIn's would. */
  const listen = () => document.querySelector('ul')!.addEventListener('click', (event) => {
    event.preventDefault();
    clicked.push((event.target as Element).textContent!);
  });

  it('scrolls to the card and clicks its link once, without reporting it as the owner’s click on LinkedIn', async () => {
    const { events, before } = watch();
    listen();
    events.length = 0;
    open!('303');
    await settle();
    expect(scrolledTo).toEqual(['Product Designer']);
    expect(clicked).toEqual(['Product Designer']);
    expect(events).toEqual([]);
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('clicks the card itself in the layout whose cards have no link', () => {
    watch('/jobs/search-results/');
    document.querySelector('ul')!.innerHTML = '<div role="button" componentkey="job-card-component-ref-707"><p>Data Engineer</p><p>Birch</p><button>Dismiss</button></div>';
    listen();
    open!('707');
    expect(clicked).toEqual(['Data EngineerBirchDismiss']);
  });

  it('waits for a card LinkedIn has emptied, and clicks it once it is drawn', async () => {
    watch();
    listen();
    const card = document.querySelector('[data-job-id="303"]')!;
    const content = card.innerHTML;
    card.replaceChildren();
    open!('303');
    expect(scrolledTo).toHaveLength(1);
    expect(clicked).toEqual([]);
    card.innerHTML = content;
    await settle();
    expect(clicked).toEqual(['Product Designer']);
  });

  it.each([
    ['the owner clicks another card first', () => document.querySelector<HTMLElement>('[data-job-id="404"] p')!.click(), ['Example Industries']],
    ['the panel closes', () => stop!(), []],
    ['three seconds pass', () => vi.advanceTimersByTime(3000), []],
  ])('gives up when %s', async (_, meanwhile, expected) => {
    vi.useFakeTimers();
    watch();
    listen();
    const card = document.querySelector('[data-job-id="303"]')!;
    const content = card.innerHTML;
    card.replaceChildren();
    open!('303');
    meanwhile();
    card.innerHTML = content;
    await vi.advanceTimersByTimeAsync(500);
    expect(clicked).toEqual(expected);
  });

  it('opens only the last job clicked in the panel', async () => {
    watch();
    listen();
    document.querySelector('[data-job-id="303"]')!.replaceChildren();
    open!('303');
    open!('505');
    await settle();
    expect(clicked).toEqual(['Site Reliability Engineer']);
  });
});

it('names a picked job as its own page would', () => {
  expect(pickedJob({ id: '101', title: 'Platform Engineer (m/w/d)', company: 'Example Systems', label: 'Saved' })).toEqual({
    job: extractJob(new DOMParser().parseFromString('<title>Platform Engineer (m/w/d) | Example Systems | LinkedIn</title>', 'text/html'), `${origin}/jobs/view/101/`),
    label: 'Saved',
  });
  expect(pickedJob({ title: 'No id', company: 'Example' })).toBeUndefined();
});

describe('what the owner knows about each job', () => {
  const posting = { id: '101', title: 'Platform Engineer', company: 'Example Systems' };
  const label = (app: Application, job = posting) => {
    const [row] = jobRows([job], [app], now);
    return [row!.tone, row!.label];
  };

  it('names every status of the posting itself', () => {
    expect(label(application('101', 'applied'))).toEqual(['applied', 'Applied 9 days ago']);
    expect(label(application('101', 'rejected'))).toEqual(['rejected', 'Rejected 3 days ago · Applied 9 days ago']);
    expect(label(application('101', 'offer'))).toEqual(['offer', 'Offer 3 days ago · Applied 9 days ago']);
    expect(label(application('101', 'interviewing'))).toEqual(['interviewing', 'Interviewing for 3 days · Applied 9 days ago']);
  });

  it('never calls a job new when it is on the board without being sent, or was withdrawn', () => {
    expect(label(application('101', 'saved'))).toEqual(['saved', 'Saved 3 days ago']);
    expect(label(application('101', 'filled'))).toEqual(['filled', 'Filled 3 days ago, not sent']);
    expect(label(application('101', 'withdrawn'))).toEqual(['withdrawn', 'Withdrawn 3 days ago']);
  });

  it('says possibly for a match by name, and names another role at the company', () => {
    const elsewhere = { url: 'https://example.com/1' };
    expect(label(application('1', 'rejected', elsewhere))).toEqual(['rejected', 'Possibly rejected 3 days ago · Applied 9 days ago']);
    expect(label(application('1', 'saved', elsewhere))).toEqual(['saved', 'Possibly saved 3 days ago']);
    expect(label(application('909', 'rejected', { title: 'UX Researcher' })))
      .toEqual(['company', 'Other role rejected 3 days ago · Applied 9 days ago']);
  });

  it('says only the latest in a list row, and points to the job that says so when it may be another opening', () => {
    const row = (app: Application) => jobRows([posting], [app], now)[0]!;
    const elsewhere = { url: 'https://example.com/1' };
    const said = (app: Application) => [row(app).line, pickedJob(row(app))?.other];
    expect(said(application('101', 'rejected'))).toEqual(['Rejected 3 days ago', undefined]);
    expect(said(application('1', 'interviewing', elsewhere))).toEqual(['Possibly interviewing for 3 days', row(application('1', 'interviewing', elsewhere)).tracked!.id]);
    expect(said(application('1', 'offer', elsewhere))[0]).toBe('Possible offer 3 days ago');
    expect(said(application('909', 'rejected', { title: 'UX Researcher' }))[0]).toBe('Other role rejected 3 days ago');
    expect(said(application('909', 'saved', { title: 'UX Researcher' }))).toEqual([undefined, undefined]);
  });

  it('prefers the application over a save of the same posting, as the page labels do', () => {
    const [row] = jobRows([posting], [application('101', 'saved'), application('2', 'applied', { url: 'https://example.com/2' })], now);
    expect([row!.tone, row!.label]).toEqual(['applied', 'Possibly applied 9 days ago']);
  });

  it('treats a job at a company where another role was only saved as new', () => {
    expect(label(application('909', 'saved', { title: 'UX Researcher' }))).toEqual([undefined, undefined]);
  });

  it('links to a posting by its numeric id only', () => {
    expect(postingUrl(posting)).toBe(`${origin}/jobs/view/101/`);
    expect(postingUrl({ ...posting, id: '101/../../feed' })).toBeUndefined();
    expect(postingUrl({ title: 'A', company: 'B' })).toBeUndefined();
  });
});
