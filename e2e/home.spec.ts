import { expect, test } from './test';
import type { Page } from '@playwright/test';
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

test('hides a widget, reorders it, keeps both after reload, and switches the recent events range', async ({ page }) => {
  const run = Date.now().toString(36);
  const todayId = `home-today-${run}`;
  const olderId = `home-older-${run}`;
  const now = Date.now();
  const twoDaysAgo = now - 2 * DAY;
  await push(appliedJob(todayId, 'Home Today Co', now));
  await push(appliedJob(olderId, 'Home Older Co', twoDaysAgo));
  try {
    await page.goto(`${server()}/`);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.locator('[data-widget="found"]')).toBeVisible();
    await expect(page.locator('[data-widget]').first()).toHaveAttribute('data-widget', 'replies');

    await page.getByRole('button', { name: 'Customize' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const found = dialog.getByRole('checkbox', { name: 'Found in your email' });
    await expect(found).toBeChecked();
    await found.uncheck();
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

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.locator('[data-widget="found"]')).toHaveCount(0);
    const order = await page.locator('[data-widget]').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-widget')));
    expect(order.slice(0, 2)).toEqual(['waiting', 'replies']);

    await page.getByRole('button', { name: 'Customize' }).click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Found in your email' })).not.toBeChecked();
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
    await forget([todayId, olderId]);
  }
});
