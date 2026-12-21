import { expect, test } from './test';
import type { Page } from '@playwright/test';
import { pullAllChanges } from './fixtures';
import { seedJob } from './seed';

// Visual regression for the screens that carry the design system: Today, the board, a job page, Settings and the
// landing hero. A change that moves a pixel fails here, so a deliberate redesign regenerates the baselines
// (`pnpm e2e:visual:update`) and the diff shows up in review next to the code.
//
// Shard-safe: the file name sorts first, so in whichever shard it lands it runs before any spec that leaves jobs
// behind, and the database then holds only the global seed job. beforeAll fails loudly if that is not true.
// Baselines are rendered on Linux Chromium in the Playwright image, like CI (see scripts/visual-baselines.sh).

const server = () => process.env.E2E_SERVER!;
const token = () => process.env.E2E_TOKEN!;
const DAY = 86_400_000;

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'dark', reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC' });
test.setTimeout(120_000);

interface Seed {
  id: string;
  company: string;
  title: string;
  status: 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected';
  location: string;
  /** Whole days before now the application was sent; the page shows how long it has waited. Never under 7, so what
   *  "this week" counts does not depend on the weekday the test runs ("last week" does, so settle() fixes it); 15 is past the 14 days that count as quiet. */
  sentDaysAgo?: number;
  notes?: string;
}

/** Seeds without ids: beforeAll gives each run its own, because a deleted id stays a tombstone and would swallow a retry's upsert. */
const seeds: Omit<Seed, 'id'>[] = [
  { company: 'Fieldwork Labs', title: 'Staff Engineer, Platform', status: 'saved', location: 'Berlin' },
  { company: 'Harbor Analytics', title: 'Senior Frontend Engineer', status: 'applied', location: 'Remote', sentDaysAgo: 8 },
  { company: 'Northwind Systems', title: 'Full-stack Developer', status: 'applied', location: 'Hamburg', sentDaysAgo: 15, notes: 'Referred by a former colleague.' },
  { company: 'Kestrel Health', title: 'Product Engineer', status: 'interviewing', location: 'Remote', sentDaysAgo: 9 },
  { company: 'Lumen Freight', title: 'Engineering Lead', status: 'offer', location: 'Munich', sentDaysAgo: 21 },
  { company: 'Orbit Retail', title: 'Backend Engineer', status: 'rejected', location: 'Remote', sentDaysAgo: 16 },
];
/** The job page the screenshot is taken of. */
const detailIndex = 3;
let jobs: Seed[] = [];
let seededAt = 0;

async function push(mutation: unknown) {
  const response = await fetch(`${server()}/api/sync`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    body: JSON.stringify(mutation),
  });
  expect(response.ok, `sync push failed: ${response.status}`).toBe(true);
}

function upsert(job: Seed, now: number) {
  const sent = job.sentDaysAgo === undefined ? undefined : now - job.sentDaysAgo * DAY;
  const created = sent ?? now - 2 * DAY;
  const history = job.status === 'saved' ? [{ status: 'saved', at: created }]
    : [{ status: 'applied', at: sent! }, ...(job.status === 'applied' ? [] : [{ status: job.status, at: sent! + 4 * DAY }])];
  return {
    kind: 'upsert',
    job: {
      id: job.id, company: job.company, title: job.title, location: job.location, source: 'Company site', status: job.status,
      appliedAt: sent, createdAt: created, updatedAt: now, notes: job.notes ?? '',
      url: `https://jobs.example.com/${job.id}`, urlKey: `jobs.example.com/${job.id}`, history,
    },
  };
}

test.beforeAll(async () => {
  const now = Date.now();
  seededAt = now;
  jobs = seeds.map((seed, index) => ({ ...seed, id: `visual-${now.toString(36)}-${index}` }));
  for (const job of jobs) await push(upsert(job, now));
  // The only jobs on the server are the global seed and ours; anything else would end up in the screenshots.
  const active = new Map<string, boolean>();
  for (const change of await pullAllChanges(server(), token())) {
    if (change.kind === 'upsert' && change.job) active.set(change.job.id, true);
    else if (change.kind === 'delete' && change.id) active.set(change.id, false);
  }
  const foreign = [...active].filter(([id, live]) => live && id !== seedJob.id && !jobs.some((job) => job.id === id)).map(([id]) => id);
  expect(foreign, 'Another spec left jobs behind. The visual specs must run first in their shard: keep the 00- prefix.').toEqual([]);
});

test.afterAll(async ({ browser }) => {
  const updatedAt = Date.now() + 60_000;
  for (const { id } of jobs) await push({ kind: 'delete', id, updatedAt });
  // Soft delete leaves them in Trash, where they would change Settings on a retry and pile up until the 90 days end.
  const page = await browser.newPage();
  try {
    await page.goto(`${server()}/trash`);
    const empty = page.getByRole('button', { name: 'Empty Trash' });
    await expect(empty).toBeVisible();
    page.once('dialog', (dialog) => {
      dialog.accept().catch((error: unknown) => console.error('izipply: could not accept the Empty Trash dialog', error));
    });
    await empty.click();
    await expect(page.getByText(/deleted forever\./)).toBeVisible();
    await expect(page.getByText('Trash is empty. Jobs you delete land here.')).toBeVisible();
  } finally {
    await page.close();
  }
});

/** Fixed text for every server-rendered date, relative time and live value that would otherwise move between runs. */
const FIXED_TEXT = {
  pageMeta: 'Monday, 1 January',
  time: '1 Jan 2026',
  when: '2 days ago',
  days: '15 days',
  jobBasics: 'Applied 1 Jan 2026 · 2 weeks ago',
  connection: 'Last sync just now',
  device: 'Created 1 Jan 2026. Last used 1 Jan 2026.',
  dateInput: '2026-01-01',
  lastWeek: '2 last week',
};

/** The page is still while webfonts, images and the settled layout are in: nothing animates or loads after this. */
async function settle(page: Page) {
  await page.evaluate(async (fixed) => {
    let applying = false;
    const setText = (selector: string, text: string) => {
      for (const element of document.querySelectorAll(selector)) {
        // Keep any child elements (the connection dot) and replace the text beside them.
        const textNodes = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
        const [first, ...rest] = textNodes;
        if (first) {
          if (first.nodeValue !== text) first.nodeValue = text;
          for (const extra of rest) if (extra.nodeValue !== '') extra.nodeValue = '';
        } else if (element.textContent !== text) {
          element.textContent = text;
        }
      }
    };
    const apply = () => {
      // Dates come from the server's clock, so replace their text rather than masking: a mask box grows and shrinks with
      // "Monday, 14 December", which makes the screenshot depend on the day it runs.
      setText('.page-meta', fixed.pageMeta);
      setText('time', fixed.time);
      setText('.when', fixed.when);
      setText('.days', fixed.days);
      setText('.job-basics-meta', fixed.jobBasics);
      setText('.ext-conn-state', fixed.connection);
      setText('.device p.hint', fixed.device);
      // Proof of efforts counts the seeded jobs sent this calendar month, so its figures change as the month moves on.
      // The global seed job is sent now, so the widget always shows figures, never its empty state.
      for (const [index, [figure, unit]] of ([['4', 'entries'], ['4 applications', '0 own records']] as const).entries()) {
        const dd = document.querySelectorAll('section[aria-labelledby="efforts-h"] dd')[index];
        if (!dd) continue;
        // JSX splits "{n} applications" into several text nodes: the first carries the figure, the rest are emptied.
        const [first, ...rest] = [...dd.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
        if (first && first.nodeValue !== figure) first.nodeValue = figure;
        for (const extra of rest) if (extra.nodeValue !== '') extra.nodeValue = '';
        const span = dd.querySelector('span');
        if (span && span.textContent !== unit) span.textContent = unit;
      }
      // On a Monday the jobs sent 8 and 9 days ago fall before last week, so this count depends on the weekday.
      for (const note of document.querySelectorAll('dd small, dd span')) {
        if (/^\d+ last week$/.test(note.textContent ?? '') && note.textContent !== fixed.lastWeek) note.textContent = fixed.lastWeek;
      }
      for (const [index, value] of ['1.0.0', '1h 0m', '1 ms', '1.0 MB', '7', '0', '0'].entries()) {
        const figure = document.querySelectorAll('section[aria-labelledby="health-h"] dd')[index];
        if (figure && figure.textContent !== value) figure.textContent = value;
      }
      for (const input of document.querySelectorAll('input[type="date"]')) {
        if (input instanceof HTMLInputElement && input.value !== fixed.dateInput) {
          input.value = fixed.dateInput;
          input.setAttribute('value', fixed.dateInput);
        }
      }
    };
    apply();
    // Hydration can replace a text node once after it first appears; keep the fixed text in place until the screenshot.
    const observer = new MutationObserver(() => {
      if (applying) return;
      applying = true;
      apply();
      applying = false;
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    // Geist Mono is only drawn in a few places (<code>), so ask for it rather than waiting for a page to use it.
    await document.fonts.load('14px "Geist Mono Variable"');
    await document.fonts.ready;
    // Only the images on screen: a lazy one below the fold never loads, so waiting for it would never end.
    const onScreen = [...document.images].filter((image) => {
      const { top, bottom } = image.getBoundingClientRect();
      return bottom > 0 && top < innerHeight;
    });
    await Promise.all(onScreen.map((image) => image.decode().catch((error: unknown) => console.error('izipply: could not decode an image for the visual check', error))));
  }, FIXED_TEXT);
  expect(await page.evaluate(() => document.fonts.check('14px "Geist Variable"')), 'Geist did not load').toBe(true);
  expect(await page.evaluate(() => document.fonts.check('14px "Geist Mono Variable"')), 'Geist Mono did not load').toBe(true);
}
/** Marks the sync token used so the connection row stays recent, and freezes Date inside the page to the same run. */
async function open(page: Page, path: string) {
  await page.clock.setFixedTime(seededAt);
  const response = await fetch(`${server()}/api/sync?cursor=0`, { headers: { authorization: `Bearer ${token()}` } });
  expect(response.ok, `sync touch failed: ${response.status}`).toBe(true);
  await page.goto(`${server()}${path}`);
}

const shot = (page: Page, name: string, options: { fullPage?: boolean } = {}) =>
  expect(page).toHaveScreenshot(`${name}.png`, { fullPage: options.fullPage, stylePath: 'e2e/visual.css' });

test('Home', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await settle(page);
  await shot(page, 'home', { fullPage: true });
});

test('the board', async ({ page }) => {
  await open(page, '/board');
  await expect(page.getByText('Harbor Analytics')).toBeVisible();
  await settle(page);
  await shot(page, 'board', { fullPage: true });
});

test('a job page', async ({ page }) => {
  const detail = jobs[detailIndex]!;
  await open(page, `/jobs/${detail.id}`);
  await expect(page.getByRole('heading', { name: detail.title })).toBeVisible();
  await settle(page);
  await shot(page, 'job', { fullPage: true });
});

test('Settings', async ({ page }) => {
  await open(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await settle(page);
  await shot(page, 'settings', { fullPage: true });
});

test('the landing hero', async ({ page }) => {
  await open(page, '/en');
  await expect(page.locator('h1')).toBeVisible();
  await settle(page);
  // The first screen only: the page below it is long, and the hero is where the brand and the accent show.
  await shot(page, 'landing-hero');
});
