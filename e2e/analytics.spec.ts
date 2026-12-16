import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { forget, push, server } from './sync';

// The analytics page. Jobs are seeded through the sync API, the way a device adds them, in a week
// far enough back that other tests' jobs cannot fall inside the range.

interface Seed {
  id: string;
  status: 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected';
  appliedAt?: number;
  history: { status: Seed['status']; at: number }[];
}

const at = (day: string) => Date.parse(`${day}T09:00:00Z`);
const run = Date.now().toString(36);
const id = (name: string) => `analytics-${run}-${name}`;

const jobs: Seed[] = [
  {
    // Turned down after interviewing: still counts as an interview, and as heard back.
    id: id('rejected'), status: 'rejected', appliedAt: at('2019-01-08'),
    history: [
      { status: 'applied', at: at('2019-01-08') },
      { status: 'interviewing', at: at('2019-01-10') },
      { status: 'rejected', at: at('2019-02-01') },
    ],
  },
  {
    id: id('offer'), status: 'offer', appliedAt: at('2019-01-15'),
    history: [{ status: 'applied', at: at('2019-01-15') }, { status: 'offer', at: at('2019-01-20') }],
  },
  {
    id: id('silent'), status: 'applied', appliedAt: at('2019-01-29'),
    history: [{ status: 'applied', at: at('2019-01-29') }],
  },
];

/** A deleted application and an unsent saved job: neither may appear in analytics. */
const deletedJob: Seed = {
  id: id('deleted'), status: 'applied', appliedAt: at('2019-01-08'),
  history: [{ status: 'applied', at: at('2019-01-08') }],
};
const unsentJob: Seed = {
  id: id('unsent'), status: 'saved',
  history: [{ status: 'saved', at: at('2019-01-09') }],
};
const hidden: Seed[] = [deletedJob, unsentJob];

function application(job: Seed) {
  const created = job.appliedAt ?? at('2019-01-09');
  return {
    kind: 'upsert',
    job: {
      id: job.id, company: job.id, title: 'Engineer', location: '', source: 'e2e', status: job.status,
      appliedAt: job.appliedAt, createdAt: created, updatedAt: created + 3_600_000, notes: '',
      url: `https://jobs.example.com/${job.id}`, urlKey: `jobs.example.com/${job.id}`, history: job.history,
    },
  };
}

test.beforeAll(async () => {
  for (const job of jobs) await push(application(job));
  await push(application(deletedJob));
  await push({ kind: 'delete', id: deletedJob.id, updatedAt: at('2019-02-02') });
  await push(application(unsentJob));
});

test.afterAll(async () => {
  await forget([...jobs, ...hidden].map((job) => job.id));
});

const chart = (page: Page) => page.getByRole('table', { name: /Applications sent each week/ });
const outcomes = (page: Page) => page.getByRole('region', { name: 'What came back' });
const step = (page: Page, key: string) => outcomes(page).locator(`[data-step="${key}"]`);
/** A week's table cells: sent, heard back, interviewed. */
const cells = (page: Page, week: string) => chart(page).locator(`[data-week="${week}"]`).getByRole('cell');
const showNumbers = (page: Page) => page.getByText('Show weekly numbers').click();

test('weekly volume and conversions come from sent applications in the chosen range', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);

  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'From', exact: true })).toHaveValue('2019-01-07');
  await expect(page.getByRole('textbox', { name: 'To', exact: true })).toHaveValue('2019-02-03');
  await expect(page.getByText(/7 Jan – 3 Feb 2019 · 4 weeks/)).toBeVisible();

  await showNumbers(page);
  await expect(chart(page).getByRole('row')).toHaveCount(5);
  await expect(cells(page, '2019-01-07')).toHaveText(['1', '1', '1']);
  await expect(cells(page, '2019-01-14')).toHaveText(['1', '1', '1']);
  await expect(cells(page, '2019-01-21')).toHaveText(['0', '0', '0']);
  await expect(cells(page, '2019-01-28')).toHaveText(['1', '0', '0']);

  // Deleted and unsent jobs are left out; each job counts once however many stages it passed.
  await expect(step(page, 'sent')).toContainText('3');
  await expect(step(page, 'sent')).toContainText('100%');
  await expect(step(page, 'heard')).toContainText('2');
  await expect(step(page, 'heard')).toContainText('67%');
  await expect(step(page, 'interviewing')).toContainText('2');
  await expect(step(page, 'offers')).toContainText('1');
  await expect(step(page, 'offers')).toContainText('33%');
  // The proxy is spelled out: status changes, not every reply; no interview inferred from a rejection.
  await expect(page.getByText(/status changes you confirmed/)).toBeVisible();
  await expect(page.getByText(/not from every email reply/)).toBeVisible();
  await expect(page.getByText(/A rejection alone doesn’t count as an interview/)).toBeVisible();
  await expect(step(page, 'interviewing')).toContainText('Interviewed');
});

test('the date controls redraw the range', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);

  await page.getByRole('textbox', { name: 'From', exact: true }).fill('2019-01-14');
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('2019-01-20');
  await page.getByRole('button', { name: 'Show', exact: true }).click();

  await expect(page).toHaveURL(/from=2019-01-14&to=2019-01-20/);
  await expect(page.getByText(/14 Jan – 20 Jan 2019 · 1 week/)).toBeVisible();
  await showNumbers(page);
  await expect(chart(page).getByRole('row')).toHaveCount(2);
  await expect(cells(page, '2019-01-14')).toHaveText(['1', '1', '1']);
  await expect(step(page, 'sent')).toContainText('1');
  await expect(step(page, 'offers')).toContainText('1');

  // A range with nothing sent says so instead of drawing an empty chart.
  await page.getByRole('textbox', { name: 'From', exact: true }).fill('2019-01-01');
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('2019-01-06');
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No applications sent in this range' })).toBeVisible();
  await expect(chart(page)).toHaveCount(0);
});

test('a quick range moves the date fields with it', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const ranges = page.getByRole('navigation', { name: 'Quick ranges' });
  const from = page.getByRole('textbox', { name: 'From', exact: true });
  await expect(ranges.locator('[aria-current]')).toHaveCount(0);

  await ranges.getByRole('link', { name: '1 year' }).click();
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await expect(ranges.getByRole('link', { name: '1 year' })).toHaveAttribute('aria-current', 'true');
  await expect(from).toHaveValue(new URL(page.url()).searchParams.get('from')!);

  // The default range keeps a clean address, and the fields still follow.
  const yearStart = await from.inputValue();
  await ranges.getByRole('link', { name: '12 weeks' }).click();
  await expect(page).toHaveURL(/\/analytics$/);
  await expect(ranges.getByRole('link', { name: '12 weeks' })).toHaveAttribute('aria-current', 'true');
  await expect(from).not.toHaveValue(yearStart);
});

test('the weekly chart answers the pointer and the arrow keys, and sources are compared', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const bars = page.getByRole('group', { name: /Applications sent each week/ });
  const week = (days: string) => bars.getByRole('img', { name: new RegExp(`^${days}`) });

  await week('7 Jan – 13 Jan 2019').hover();
  await expect(page.getByText('1 heard back, 1 interviewed')).toBeVisible();

  // One tab stop, on the last week; arrows walk the others and Escape hides the tooltip.
  await week('28 Jan – 3 Feb 2019').focus();
  await expect(bars.locator('[tabindex="0"]')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await page.keyboard.press('ArrowLeft');
  await expect(week('21 Jan – 27 Jan 2019')).toBeFocused();
  await expect(page.getByText('0 heard back, 0 interviewed')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(week('7 Jan – 13 Jan 2019')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByText('1 heard back, 1 interviewed')).toBeHidden();

  const sources = page.getByRole('region', { name: 'Sources' }).getByRole('row', { name: /Direct \/ Other/ });
  await expect(sources).toContainText('3');
  await expect(sources).toContainText('67%');
});

test('stat values never wrap at a medium window width and pages stay inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();

  // The four-column strip is too narrow beside the sidebar here, so it steps down to two columns
  // rather than squeezing a value onto a second line.
  const wrapped = await page.locator('.stats .stat dd').evaluateAll((values) => values.flatMap((dd) => {
    const value = dd.firstChild;
    if (!value) return [];
    const range = document.createRange();
    range.selectNodeContents(value);
    const lines = new Set([...range.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => Math.round(rect.top / 4)));
    return lines.size > 1 ? [(value.textContent ?? '').trim()] : [];
  }));
  expect(wrapped).toEqual([]);

  for (const path of ['/', '/board', '/settings']) {
    await page.goto(`${server()}${path}`);
    for (const width of [320, 761, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test('the Analytics tab fits the phone navigation', async ({ page }) => {
  await page.goto(`${server()}/analytics`);

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');

  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(nav.getByRole('link')).toHaveCount(6);

    const boxes = await nav.getByRole('link').evaluateAll((nodes) => nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { text: node.textContent, left: box.left, right: box.right, height: box.height };
    }));
    for (const box of boxes) {
      expect(box.left, box.text ?? '').toBeGreaterThanOrEqual(0);
      expect(box.right, box.text ?? '').toBeLessThanOrEqual(width);
      expect(box.height, box.text ?? '').toBeGreaterThanOrEqual(44);
    }

    // Nothing on the page may push the layout sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
