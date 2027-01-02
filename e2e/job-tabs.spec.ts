import type { Request } from '@playwright/test';
import { expect, test } from './test';
import { forget, seedJob, server } from './sync';

const seeded: string[] = [];

async function seed(id: string, company: string, overrides: Record<string, unknown> = {}) {
  seeded.push(id);
  return seedJob(id, company, overrides);
}

test.afterEach(async () => {
  await forget(seeded.splice(0));
});

test('job tabs switch by URL and link, open old anchors, and keep other query parameters', async ({ page }) => {
  const id = await seed('tabs-nav', 'Tab Nav Co', { notes: 'Original notes' });
  await page.goto(`${server()}/jobs/${id}?tab=details&history-q=Offer`);
  const tab = (name: string) => page.getByRole('link', { name, exact: true });
  await expect(page.getByRole('navigation', { name: 'Job sections' }).getByRole('link'))
    .toHaveText(['Timeline', 'Details', 'Posting & fit', 'Interview prep']);
  await expect(tab('Details')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Edit details' })).toBeVisible();
  await expect(page.locator('.job-form')).toBeVisible();
  await expect(page.getByRole('region', { name: 'What’s happened' })).toBeHidden();

  // Every panel is already in the DOM, so a tab click updates the address without an RSC request.
  const navigations: string[] = [];
  const recordNavigation = (request: Request) => {
    // The sidebar prefetches its own links at any moment; only a request for this job is a tab navigation.
    if (new URL(request.url()).pathname !== `/jobs/${id}`) return;
    const headers = request.headers();
    if (headers.rsc === '1' || headers['next-router-state-tree']) navigations.push(request.url());
  };
  page.on('request', recordNavigation);
  await tab('Timeline').click();
  await expect(page).toHaveURL(`${server()}/jobs/${id}?tab=timeline&history-q=Offer`);
  await expect(tab('Timeline')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'What’s happened' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Schedule' })).toBeVisible();
  page.off('request', recordNavigation);
  expect(navigations).toEqual([]);

  // A saved section anchor opens the tab that holds that section.
  await page.goto(`${server()}/jobs/${id}#prep`);
  await expect(tab('Interview prep')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'Interview preparation' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'What’s happened' })).toBeHidden();

  // An unknown tab falls back to Timeline.
  await page.goto(`${server()}/jobs/${id}?tab=unknown`);
  await expect(tab('Timeline')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'What’s happened' })).toBeVisible();
});

test('tabs fill the bar on desktop and keep the phone grid without overflow', async ({ page }) => {
  const id = await seed('tabs-width', 'Tab Width Co');
  const pages = [
    { path: `/jobs/${id}`, selector: 'nav.settings-tabs[aria-label="Job sections"]', columns: 2, rows: 2 },
    { path: '/settings', selector: 'nav.settings-tabs[aria-label="Settings sections"]', columns: 3, rows: 2 },
  ];
  const measure = (selector: string) => page.locator(selector).evaluate((nav) => {
    const style = getComputedStyle(nav);
    const box = nav.getBoundingClientRect();
    const tabs = [...nav.children].map((child) => {
      const rect = child.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, width: rect.width, text: child.textContent ?? '' };
    }).sort((a, b) => a.left - b.left);
    return {
      innerLeft: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
      innerRight: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      tabs,
    };
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  for (const target of pages) {
    await page.goto(`${server()}${target.path}`);
    const bar = await measure(target.selector);
    expect(Math.abs(bar.tabs[0]!.left - bar.innerLeft), `${target.path} left edge`).toBeLessThan(1);
    expect(Math.abs(bar.tabs.at(-1)!.right - bar.innerRight), `${target.path} right edge`).toBeLessThan(1);
    expect(new Set(bar.tabs.map((tab) => Math.round(tab.top))).size, `${target.path} row count`).toBe(1);
    for (let index = 1; index < bar.tabs.length; index += 1) {
      expect(Math.abs(bar.tabs[index]!.left - bar.tabs[index - 1]!.right - 4), `${target.path} gap ${index}`).toBeLessThan(0.5);
    }
    for (const tab of bar.tabs) expect(tab.width, `${target.path} ${tab.text}`).toBeGreaterThan(40);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const target of pages) {
    await page.goto(`${server()}${target.path}`);
    const bar = await measure(target.selector);
    expect(new Set(bar.tabs.map((tab) => Math.round(tab.left))).size, `${target.path} mobile columns`).toBe(target.columns);
    expect(new Set(bar.tabs.map((tab) => Math.round(tab.top))).size, `${target.path} mobile rows`).toBe(target.rows);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${target.path} overflow`).toBeLessThanOrEqual(0);
  }
});

test('saving details keeps the Details tab selected after the server action and reload', async ({ page }) => {
  const id = await seed('tabs-save', 'Tab Save Co', { notes: 'First note' });
  await page.goto(`${server()}/jobs/${id}?tab=details`);
  const form = page.locator('.job-form');
  await form.getByLabel('Notes').fill('Edited on details');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form.getByRole('status')).toContainText('Saved.');
  await expect(page).toHaveURL(`${server()}/jobs/${id}?tab=details`);
  await expect(page.getByRole('link', { name: 'Details', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Timeline', exact: true })).not.toHaveAttribute('aria-current', 'page');
  await expect(form.getByLabel('Notes')).toHaveValue('Edited on details');

  await page.reload();
  await expect(page.getByRole('link', { name: 'Details', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.job-form').getByLabel('Notes')).toHaveValue('Edited on details');
});

test('settings tabs switch on the client without an RSC request', async ({ page }) => {
  await page.goto(`${server()}/settings`);
  const appearance = page.getByRole('link', { name: 'Appearance', exact: true });
  const data = page.getByRole('link', { name: 'Export & data', exact: true });
  await expect(appearance).toHaveAttribute('aria-current', 'page');

  const navigations: string[] = [];
  const recordNavigation = (request: Request) => {
    const headers = request.headers();
    if ((headers.rsc === '1' || headers['next-router-state-tree']) && request.url().includes('/settings')) {
      navigations.push(request.url());
    }
  };
  page.on('request', recordNavigation);
  await data.click();
  await expect(page).toHaveURL(`${server()}/settings?tab=data`);
  await expect(data).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Export your jobs' })).toBeVisible();
  page.off('request', recordNavigation);
  expect(navigations).toEqual([]);
});
