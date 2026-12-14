import type { Page } from '@playwright/test';
import { expect, loseServer, openJobs, test, turnOnSync } from './fixtures';

/** JS requests the page made, including lazy chunks loaded after an interaction. */
function scriptRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.js')) urls.push(request.url());
  });
  return urls;
}

const job = {
  id: 'lazy-drawer-job',
  company: 'Drawerco',
  title: 'Lazy Load Engineer',
  location: 'Berlin',
  url: 'https://boards.example.com/drawerco/1',
  urlKey: 'boards.example.com/drawerco/1',
  source: 'Greenhouse',
  status: 'applied' as const,
  appliedAt: 1_700_000_000_000,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  notes: '',
  requirements: ['TypeScript', 'Kubernetes'],
  history: [{ status: 'applied' as const, at: 1_700_000_000_000 }],
};

test('the offline local board chunk loads on demand and mounts', async ({ context, extensionId, server, token }) => {
  const dashboard = await context.newPage();
  const scripts = scriptRequests(dashboard);
  // Settings first, so the Jobs page with the compact list mounts only after sync is on and the local board has
  // never been rendered or requested yet.
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html#settings`);
  await turnOnSync(dashboard, server, token);
  await openJobs(dashboard);
  await expect(dashboard.locator('.compact-jobs')).toBeVisible();
  const before = scripts.length;

  await loseServer(dashboard);
  await expect(dashboard.locator('.board')).toBeVisible();
  await expect(dashboard.locator('.board .card', { hasText: 'Seed Company' })).toBeVisible();
  await expect.poll(() => scripts.length).toBeGreaterThan(before);
});

test('the job drawer and resume fit chunks load on demand and mount', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  const scripts = scriptRequests(dashboard);
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await dashboard.evaluate(async ({ job }) => {
    await chrome.storage.local.set({ applications: [job], resumeText: 'TypeScript and Kubernetes developer' });
  }, { job });
  await dashboard.reload();
  await expect(dashboard.locator('.board .card', { hasText: 'Drawerco' })).toBeVisible();
  const beforeDrawer = scripts.length;

  await dashboard.locator('.board .card', { hasText: 'Drawerco' }).click();
  const drawer = dashboard.getByRole('dialog', { name: 'Drawerco' });
  await expect(drawer).toBeVisible();
  await expect.poll(() => scripts.length).toBeGreaterThan(beforeDrawer);

  const beforeFit = scripts.length;
  await drawer.getByRole('tab', { name: 'Resume fit' }).click();
  await expect(drawer.getByText('Missing keywords')).toBeVisible();
  await expect.poll(() => scripts.length).toBeGreaterThan(beforeFit);
});

test('the profile chunk loads on demand from the keyboard shortcut and mounts', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  const scripts = scriptRequests(dashboard);
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html#applications`);
  await expect(dashboard.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible();
  const before = scripts.length;

  await dashboard.keyboard.press('Alt+Shift+Digit2');
  await expect(dashboard.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expect(dashboard.getByLabel('First name (Vorname)')).toBeVisible();
  await expect.poll(() => scripts.length).toBeGreaterThan(before);
});
