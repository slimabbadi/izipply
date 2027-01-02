import { randomUUID } from 'node:crypto';
import { expect, test } from './test';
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
let namespace: string;
const id = (name: string) => `analytics-${namespace}-${name}`;

const jobs: Seed[] = [
  {
    // Turned down after interviewing: still counts as an interview, and as heard back.
    id: 'rejected', status: 'rejected', appliedAt: at('2019-01-08'),
    history: [
      { status: 'applied', at: at('2019-01-08') },
      { status: 'interviewing', at: at('2019-01-10') },
      { status: 'rejected', at: at('2019-02-01') },
    ],
  },
  {
    id: 'offer', status: 'offer', appliedAt: at('2019-01-15'),
    history: [{ status: 'applied', at: at('2019-01-15') }, { status: 'offer', at: at('2019-01-20') }],
  },
  {
    id: 'silent', status: 'applied', appliedAt: at('2019-01-29'),
    history: [{ status: 'applied', at: at('2019-01-29') }],
  },
];

/** A deleted application and an unsent saved job: neither may appear in analytics. */
const deletedJob: Seed = {
  id: 'deleted', status: 'applied', appliedAt: at('2019-01-08'),
  history: [{ status: 'applied', at: at('2019-01-08') }],
};
const unsentJob: Seed = {
  id: 'unsent', status: 'saved',
  history: [{ status: 'saved', at: at('2019-01-09') }],
};
const hidden: Seed[] = [deletedJob, unsentJob];

function application(job: Seed) {
  const created = job.appliedAt ?? at('2019-01-09');
  const jobId = id(job.id);
  return {
    kind: 'upsert',
    job: {
      id: jobId, company: jobId, title: 'Engineer', location: '', source: 'e2e', status: job.status,
      appliedAt: job.appliedAt, createdAt: created, updatedAt: created + 3_600_000, notes: '',
      url: `https://jobs.example.com/${jobId}`, urlKey: `jobs.example.com/${jobId}`, history: job.history,
    },
  };
}

test.beforeAll(async () => {
  // A worker can re-enter this suite after its previous fixture jobs were soft-deleted.
  namespace = randomUUID();
  for (const job of jobs) await push(application(job));
  await push(application(deletedJob));
  await push({ kind: 'delete', id: id(deletedJob.id), updatedAt: at('2019-02-02') });
  await push(application(unsentJob));
});

test.afterAll(async () => {
  await forget([...jobs, ...hidden].map((job) => id(job.id)));
});

const chart = (page: Page) => page.getByRole('table', { name: /Applications sent each week/ });
const outcomes = (page: Page) => page.getByRole('region', { name: 'What came back' });
const step = (page: Page, key: string) => outcomes(page).locator(`[data-step="${key}"]`);
/** A week's table cells: sent, heard back, interviewed. */
const cells = (page: Page, week: string) => chart(page).locator(`[data-week="${week}"]`).getByRole('cell');
const showNumbers = (page: Page) => page.getByRole('group', { name: 'Chart type' }).getByRole('button', { name: 'Table' }).click();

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

test('a quick range moves the dates under Custom with it, and a custom range is always named', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const ranges = page.getByRole('navigation', { name: 'Quick ranges' });
  const from = page.getByRole('textbox', { name: 'From', exact: true });
  await expect(ranges.locator('[aria-current]')).toHaveCount(0);
  const custom = ranges.getByRole('button', { name: /^Custom/ });

  // On a custom range the dates are open. Closed, the button says which range it is.
  await expect(from).toBeVisible();
  await custom.click();
  await expect(from).toHaveCount(0);
  await expect(custom).toHaveText('Custom: 7 Jan – 3 Feb 2019');

  await ranges.getByRole('link', { name: '1 year' }).click();
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await expect(ranges.getByRole('link', { name: '1 year' })).toHaveAttribute('aria-current', 'true');
  await expect(from).toHaveCount(0);
  await custom.click();
  await expect(from).toHaveValue(new URL(page.url()).searchParams.get('from')!);

  // The default range keeps a clean address, and the fields still follow.
  const yearStart = await from.inputValue();
  await ranges.getByRole('link', { name: '12 weeks' }).click();
  await expect(page).toHaveURL(/\/analytics$/);
  await expect(ranges.getByRole('link', { name: '12 weeks' })).toHaveAttribute('aria-current', 'true');
  await custom.click();
  await expect(from).not.toHaveValue(yearStart);
});

test('the weekly chart is whole at 1280 × 800 and starts on a phone’s first screen', async ({ page }) => {
  const box = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
    return (await page.locator('[data-chart]').boundingBox())!;
  };
  const wide = await box(1280, 800);
  expect(wide.y + wide.height).toBeLessThan(700);
  // Above the tab bar, with room for some of the bars.
  expect((await box(390, 844)).y).toBeLessThan(640);
});

test('the weekly chart answers the pointer and the arrow keys, and sources are compared', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const bars = page.getByRole('group', { name: /Applications sent each week/ });
  const week = (days: string) => bars.getByRole('link', { name: new RegExp(`^${days}`) });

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
  await expect(page.getByRole('region', { name: 'Sources' }).getByRole('columnheader', { name: 'Interviewed' })).toBeVisible();

  // Average time in each completed stage comes from the confirmed timeline.
  const stages = page.getByRole('region', { name: 'Average time in stage' });
  await expect(stages).toContainText('Applied');
  await expect(stages).toContainText('days');
});

test('a week link opens the jobs counted in it', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const bars = page.getByRole('group', { name: /Applications sent each week/ });

  await bars.getByRole('link', { name: /^14 Jan – 20 Jan 2019/ }).click();
  await expect(page).toHaveURL(/week=2019-01-14/);
  const week = page.getByRole('region', { name: 'Week of 14 Jan' });
  await expect(week.locator('ul a')).toHaveCount(1);
  await expect(week.locator('ul a')).toContainText('offer');

  // An empty week opens too and says so rather than showing another week's jobs.
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  await bars.getByRole('link', { name: /^21 Jan – 27 Jan 2019/ }).click();
  await expect(page.getByRole('region', { name: 'Week of 21 Jan' })).toContainText('No applications were sent in that week');
});

test('stat values never wrap at a medium window width and pages stay inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();

  // The four-column strip is too narrow beside the sidebar here, so it steps down to two columns
  // rather than squeezing a value onto a second line. Anchor on a visible label so the route loading
  // skeleton's own .stats strip can never be measured while the page streams in.
  const summary = page.locator('dl.stats').filter({ has: page.getByText('Response rate', { exact: true }) });
  const wrapped = await summary.locator('.stat dd').evaluateAll((values) => values.flatMap((dd) => {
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

const chartType = (page: Page) => page.getByRole('group', { name: 'Chart type' });
const outcomeView = (page: Page) => outcomes(page).getByRole('group', { name: 'Outcome view' });

test('the outcome view switches between bar and donut, remembers it and draws a single full ring', async ({ page }) => {
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const region = outcomes(page);
  const switchGroup = outcomeView(page);
  await expect(switchGroup.getByRole('button')).toHaveText(['Bar', 'Donut']);
  await expect(switchGroup.getByRole('button', { name: 'Bar' })).toHaveAttribute('aria-pressed', 'true');
  await expect(region.locator('[data-view="bar"] [data-outcome]')).toHaveCount(4);
  await expect(region.locator('svg')).toHaveCount(0);

  await switchGroup.getByRole('button', { name: 'Donut' }).click();
  await expect(switchGroup.getByRole('button', { name: 'Donut' })).toHaveAttribute('aria-pressed', 'true');
  await expect(region.locator('[data-view="donut"] svg')).toBeVisible();
  await expect(region.locator('[data-arc]')).toHaveCount(3);
  expect(await region.locator('[data-arc]').evaluateAll((arcs) => arcs.map((arc) => arc.getAttribute('data-arc'))))
    .toEqual(['offer', 'waiting', 'rejected']);
  await expect(region.getByLabel('3 sent')).toBeVisible();
  const legend = region.locator('[data-outcome]');
  await expect(legend).toHaveCount(4);
  await expect(legend.filter({ hasText: 'Offer' })).toContainText('1');
  await expect(legend.filter({ hasText: 'Still waiting' })).toContainText('1');
  expect(await page.evaluate(() => localStorage.getItem('jobfill:analytics-outcomes'))).toBe('donut');

  // Survives a reload and a changed range, where one job fills the whole ring.
  await page.reload();
  await expect(outcomeView(page).getByRole('button', { name: 'Donut' })).toHaveAttribute('aria-pressed', 'true');
  await expect(outcomes(page).locator('[data-arc]')).toHaveCount(3);
  await page.getByRole('textbox', { name: 'From', exact: true }).fill('2019-01-14');
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('2019-01-20');
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page).toHaveURL(/from=2019-01-14&to=2019-01-20/);
  await expect(outcomeView(page).getByRole('button', { name: 'Donut' })).toHaveAttribute('aria-pressed', 'true');
  const arcs = outcomes(page).locator('[data-arc]');
  await expect(arcs).toHaveCount(1);
  await expect(arcs).toHaveAttribute('data-arc', 'offer');
  await expect(arcs).toHaveAttribute('data-full', 'true');
  await expect(outcomes(page).getByLabel('1 sent')).toBeVisible();
});

test('every chart type and the donut fit the phone width without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server()}/analytics?from=2019-01-07&to=2019-02-03`);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const type of ['Bars', 'Line', 'Area', 'Table']) {
    await chartType(page).getByRole('button', { name: type }).click();
    if (type === 'Table') await expect(chart(page)).toBeVisible();
    else await expect(page.getByRole('group', { name: /Applications sent each week/ })).toBeVisible();
    expect(await overflow(), type).toBeLessThanOrEqual(0);
    const box = await chartType(page).boundingBox();
    expect(box!.x, type).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, type).toBeLessThanOrEqual(390);
  }
  await chartType(page).getByRole('button', { name: 'Bars' }).click();
  await outcomeView(page).getByRole('button', { name: 'Donut' }).click();
  await expect(outcomes(page).locator('[data-view="donut"] svg')).toBeVisible();
  expect(await overflow(), 'donut').toBeLessThanOrEqual(0);
  const donut = await outcomes(page).locator('[data-view="donut"] svg').boundingBox();
  expect(donut!.x).toBeGreaterThanOrEqual(0);
  expect(donut!.x + donut!.width).toBeLessThanOrEqual(390);
});
