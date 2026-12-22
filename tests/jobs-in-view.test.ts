import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchJobsPage } from '../src/content/jobs-in-view';
import type { JobsMessage, JobsPortMessage } from '../src/content/jobs-in-view';
import { extractJob } from '../src/lib/job';
import { jobRows, pickedJob, postingUrl } from '../src/lib/jobs-in-view';
import { LINKEDIN_HOST } from '../src/lib/linkedin-match';
import type { Application, Status } from '../src/lib/types';

const origin = `https://www.${LINKEDIN_HOST}`;
const fixture = readFileSync(join(__dirname, 'fixtures', 'linkedin-jobs.html'), 'utf8');
const now = new Date(2026, 11, 22, 12);
const ago = (days: number) => new Date(2026, 11, 22 - days, 12).getTime();
let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function watch(path = '/jobs/search/') {
  vi.stubGlobal('location', new URL(`${origin}${path}`));
  document.body.innerHTML = new DOMParser().parseFromString(fixture, 'text/html').body.innerHTML;
  const messages: JobsMessage[] = [];
  const events: JobsPortMessage[] = [];
  const before = document.documentElement.outerHTML;
  stop = watchJobsPage((message) => { if (message.type === 'jobs') messages.push(message); else events.push(message); });
  return { messages, events, before };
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
    watchJobsPage(() => {}, seen)();
    document.querySelector('[data-job-id="303"]')!.replaceChildren();
    const again: JobsMessage[] = [];
    stop = watchJobsPage((message) => { if (message.type === 'jobs') again.push(message); }, seen);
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
    expect(label(application('101', 'interviewing'))).toEqual(['interviewing', 'Interviewing · Applied 9 days ago']);
  });

  it('never calls a job new when it is on the board without being sent, or was withdrawn', () => {
    expect(label(application('101', 'saved'))).toEqual(['saved', 'Saved']);
    expect(label(application('101', 'filled'))).toEqual(['filled', 'Filled, not sent']);
    expect(label(application('101', 'withdrawn'))).toEqual(['withdrawn', 'Withdrawn']);
  });

  it('says possibly for a match by name, and names another role at the company', () => {
    const elsewhere = { url: 'https://example.com/1' };
    expect(label(application('1', 'rejected', elsewhere))).toEqual(['rejected', 'Possibly rejected 3 days ago · Applied 9 days ago']);
    expect(label(application('1', 'saved', elsewhere))).toEqual(['saved', 'Possibly saved']);
    expect(label(application('909', 'rejected', { title: 'UX Researcher' })))
      .toEqual(['company', 'Other role rejected 3 days ago · Applied 9 days ago']);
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
