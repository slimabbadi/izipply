import { deleteEmails, insertEmails } from './db';
import { expect, test } from './test';
import type { Page } from '@playwright/test';
import { seedJob } from './seed';
import { forget, push, server } from './sync';

const DAY = 86_400_000;

async function resetLayout(page: Page) {
  await page.goto(`${server()}/`);
  if (!(await page.getByRole('dialog').isVisible())) {
    await page.getByRole('button', { name: 'Customize' }).click();
  }
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Reset to default' }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
}

function appliedJob(id: string, company: string, at: number) {
  return {
    kind: 'upsert',
    job: {
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
      appliedAt: at, createdAt: at, updatedAt: at, history: [{ status: 'applied', at }],
    },
  };
}

test.afterEach(async ({ page }) => {
  await resetLayout(page);
});

test('Tailwind spacing on Home follows the 4px design scale, not the 14px root rem', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${server()}/`);
  const lead = page.locator('section[aria-labelledby="lead-h"]');
  await expect(lead).toBeVisible();
  // p-5 is 20px, a card header px-5 is 20px, and a Button's h-9 is 36px.
  await expect(lead).toHaveCSS('padding', '20px');
  await expect(page.locator('[data-fold]').first().locator(':scope > :first-child')).toHaveCSS('padding-left', '20px');
  const action = lead.getByRole('link').last();
  expect((await action.boundingBox())!.height).toBe(36);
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

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${server()}/`);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  const home = await page.locator('[data-widget]').first().evaluate((first) => {
    const grid = first.parentElement!;
    const style = getComputedStyle(grid);
    const tracks = style.gridTemplateColumns.split(' ').map((value) => Number.parseFloat(value));
    const gap = Number.parseFloat(style.columnGap);
    return {
      trackCount: tracks.length,
      widgets: [...grid.children].map((child) => {
        const box = child.getBoundingClientRect();
        const id = child.getAttribute('data-widget') ?? (child.matches('dl.stats') ? 'stats' : '');
        const span = Math.round((box.width + gap) / (tracks[0]! + gap));
        return { id, top: Math.round(box.top), span };
      }),
    };
  });
  expect(home.trackCount, 'Home wide grid has six tracks').toBe(6);
  // The stat strip sits in the grid after the needs-you widgets and spans the row like them.
  const fullWidgets = new Set(['stats', 'waiting', 'replies', 'suggestions', 'found', 'events']);
  const ids = home.widgets.map((widget) => widget.id);
  for (const [index, widget] of home.widgets.entries()) {
    if (fullWidgets.has(widget.id)) {
      expect(widget.span, `${widget.id} spans the row`).toBe(6);
      continue;
    }
    // A lone small widget between full rows takes the whole row; a run fills thirds and halves.
    const prevSmall = index > 0 && !fullWidgets.has(ids[index - 1]!);
    const nextSmall = index + 1 < ids.length && !fullWidgets.has(ids[index + 1]!);
    const inRun = prevSmall || nextSmall;
    expect(inRun ? [2, 3] : [6], `${widget.id} takes ${inRun ? 'a third or a half' : 'the row alone'}`).toContain(widget.span);
  }
  const rows = new Map<number, number>();
  for (const widget of home.widgets) rows.set(widget.top, (rows.get(widget.top) ?? 0) + widget.span);
  expect([...rows.values()], 'no Home row leaves an orphan gap').toEqual([...rows.values()].map(() => 6));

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

test('Customize Home centers the handle, checkbox and text on each row at desktop and phone widths', async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(`${server()}/`);
    await page.getByRole('button', { name: 'Customize' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const rows = await dialog.locator('li[data-widget]').evaluateAll((items) => items.map((item) => {
      const center = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      const handle = item.querySelector('button[aria-label^="Reorder"]')!;
      const checkbox = item.querySelector('input[type="checkbox"]')!;
      const text = checkbox.nextElementSibling!;
      return {
        widget: item.getAttribute('data-widget'),
        handle: center(handle),
        checkbox: center(checkbox),
        text: center(text),
        lines: Math.round(text.getBoundingClientRect().height / (12.5 * 1.4)),
      };
    }));
    expect(rows.some((row) => row.lines > 1), `a multi-line description at ${width}px`).toBe(true);
    for (const row of rows) {
      expect(Math.abs(row.handle - row.checkbox), `${row.widget} handle and checkbox at ${width}px`).toBeLessThanOrEqual(1);
      expect(Math.abs(row.checkbox - row.text), `${row.widget} checkbox and text at ${width}px`).toBeLessThanOrEqual(1);
    }
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  }
});

test('hides a widget, reorders it, keeps both after reload, and switches the recent events range', async ({ page }) => {
  const run = Date.now().toString(36);
  const todayId = `home-today-${run}`;
  const olderId = `home-older-${run}`;
  const now = Date.now();
  const twoDaysAgo = now - 2 * DAY;
  await push(appliedJob(todayId, 'Home Today Co', now));
  await push(appliedJob(olderId, 'Home Older Co', twoDaysAgo));
  // Replies shows only while one waits.
  const replyId = `home-reply-${run}`;
  await insertEmails([{ id: replyId, jobId: todayId, subject: 'Interview', kind: 'interview' }]);
  try {
    await page.goto(`${server()}/`);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.locator('[data-widget]').first()).toHaveAttribute('data-widget', 'replies');

    await page.getByRole('button', { name: 'Customize' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const repliesCheckbox = dialog.getByRole('checkbox', { name: 'Replies to check' });
    await expect(repliesCheckbox).toBeChecked();
    await repliesCheckbox.uncheck();
    const eventsCheckbox = dialog.getByRole('checkbox', { name: 'Recent events' });
    await expect(eventsCheckbox).not.toBeChecked();
    await eventsCheckbox.check();
    await dialog.evaluate((element) => element.scrollTo(0, 0));
    const replies = await dialog.locator('li[data-widget="replies"]').boundingBox();
    const handle = await dialog.locator('li[data-widget="waiting"]').getByRole('button', { name: 'Reorder Waiting to hear' }).boundingBox();
    if (!replies || !handle) throw new Error('The Home widget handle is not visible.');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(replies.x + replies.width / 2, replies.y + 4, { steps: 5 });
    await page.mouse.up();
    await expect(dialog.locator('li[data-widget]').first()).toHaveAttribute('data-widget', 'waiting');
    await dialog.getByRole('button', { name: 'Save layout' }).click();
    await expect(dialog).toBeHidden();
    // The action's revalidation updates Home in its response without a second router refresh.
    await expect(page.locator('[data-widget="replies"]')).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.locator('[data-widget="replies"]')).toHaveCount(0);
    await expect(page.locator('[data-widget]').first()).toHaveAttribute('data-widget', 'waiting');

    await page.getByRole('button', { name: 'Customize' }).click();
    const savedOrder = await dialog.locator('li[data-widget]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-widget')));
    expect(savedOrder.slice(0, 2)).toEqual(['waiting', 'replies']);
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Replies to check' })).not.toBeChecked();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Recent events' })).toBeChecked();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    const events = page.locator('[data-widget="events"]');
    await expect(events).toContainText('Home Today Co');
    await expect(events).toContainText('Home Older Co');
    await events.getByRole('group', { name: 'Event range' }).getByRole('button', { name: '1 day' }).click();
    await expect(events.getByRole('button', { name: '1 day' })).toHaveAttribute('aria-pressed', 'true');
    await expect(events).toContainText('Home Today Co');
    await expect(events).not.toContainText('Home Older Co');
    await events.getByRole('button', { name: '7 days' }).click();
    await expect(events.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    await expect(events).toContainText('Home Older Co');

    await page.reload();
    const reloaded = page.locator('[data-widget="events"]');
    await expect(reloaded.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    await expect(reloaded).toContainText('Home Older Co');
  } finally {
    await deleteEmails([replyId]);
    await forget([todayId, olderId]);
  }
});
