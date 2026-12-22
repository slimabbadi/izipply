import { deleteEmails, insertEmails } from './db';
import { expect, test } from './test';
import { seedJob } from './seed';
import { forget, push, server } from './sync';

const DAY = 86_400_000;

function appliedJob(id: string, company: string, at: number) {
  return {
    kind: 'upsert',
    job: {
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
      appliedAt: at, createdAt: at, updatedAt: at, history: [{ status: 'applied', at }],
    },
  };
}

test('Tailwind spacing on Home follows the 4px design scale, not the 14px root rem', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${server()}/`);
  const connect = page.getByRole('region', { name: 'Gmail isn’t connected' }).getByRole('link', { name: 'Connect Gmail' });
  // px-3 is 12px, and h-8 is 32px.
  await expect(connect).toHaveCSS('padding-left', '12px');
  expect((await connect.boundingBox())!.height).toBe(32);
});

test('Home has almost no layout shift at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
        if (!shift.hadRecentInput && typeof shift.value === 'number') w.__cls += shift.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`${server()}/`);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
  expect(cls, `Home CLS at 390px: ${cls}`).toBeLessThanOrEqual(0.05);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('wide screens use the balanced grids and every layout stays inside the viewport', async ({ page }) => {
  const paths = ['/', '/analytics', '/calendar', '/board', `/jobs/${seedJob.id}`];
  for (const width of [390, 1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of paths) {
      await page.goto(`${server()}${path}`);
      await expect(page.locator('h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }

  await page.goto(`${server()}/analytics`);
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  const analyticsPanels = await page.locator('section[aria-labelledby]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const title = node.querySelector('h2')?.textContent?.trim() ?? '';
    if (!['What came back', 'Sources', 'Average time in stage'].includes(title)) return [];
    const box = node.getBoundingClientRect();
    return [{ title, top: Math.round(box.top), left: Math.round(box.left) }];
  }));
  expect(analyticsPanels).toHaveLength(3);
  expect(new Set(analyticsPanels.map((panel) => panel.top)).size, 'Analytics panels share a row').toBe(1);
  expect(new Set(analyticsPanels.map((panel) => panel.left)).size, 'Analytics panels sit side by side').toBe(3);

  await page.goto(`${server()}/jobs/${seedJob.id}`);
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Timeline', exact: true })).toHaveAttribute('aria-current', 'page');
  const jobColumns = await page.locator('section[aria-labelledby]:visible').evaluateAll((nodes) => [...new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().left)))]);
  expect(jobColumns.length, 'Job detail panels sit in two columns').toBe(2);

  await page.setViewportSize({ width: 1280, height: 900 });
});

test('Home rows share three left edges across sections, and stack on one edge on a phone', async ({ page }) => {
  const run = Date.now().toString(36);
  const quiet = `home-quiet-${run}`;
  const answered = `home-answered-${run}`;
  const mail = [`home-reply-${run}`, `home-found-${run}`];
  await push(appliedJob(quiet, 'Columnco Quiet', Date.now() - 20 * DAY));
  await push(appliedJob(answered, 'Columnco Verwaltungs- und Beteiligungsgesellschaft', Date.now() - 2 * DAY));
  await insertEmails([
    { id: mail[0]!, jobId: answered, subject: 'Interview', kind: 'interview' },
    { id: mail[1]!, subject: 'Received', kind: 'received', state: 'found', company: 'Columnco Found', role: 'Analyst' },
  ]);
  /** Where each row's name, status or date, and first button start, for the reply, the quiet job and the found one. */
  const edges = () => page.locator('#replies-list > li, #quiet-list > li, #found-list > li').filter({ hasText: 'Columnco' }).evaluateAll((rows) => rows.map((row) => {
    const left = (element: Element | null) => Math.round(element!.getBoundingClientRect().left);
    return [left(row.children[0]!.firstElementChild), left(row.children[1]!.firstElementChild), left(row.querySelector('[data-slot="button"], button:not([role])'))];
  }));
  try {
    for (const width of [1280, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${server()}/`);
      const rows = await edges();
      expect(rows).toHaveLength(3);
      for (const row of rows) for (const [column, x] of row.entries()) expect(x, `column ${column} at ${width}px`).toBe(rows[0]![column]);
      const heading = await page.getByRole('heading', { name: /No answer yet/ }).evaluate((el) => Math.round(el.getBoundingClientRect().left));
      expect(heading, 'headings start on the first column').toBe(rows[0]![0]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server()}/`);
    const [reply, dated] = await edges();
    // The whole decision reads down one edge; a date stays beside the name.
    expect(new Set(reply).size).toBe(1);
    expect(dated![1]).toBeGreaterThan(dated![0]!);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await deleteEmails(mail);
    await forget([quiet, answered]);
  }
});
