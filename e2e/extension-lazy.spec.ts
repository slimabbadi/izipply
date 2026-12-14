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

test('the offline local board loads on demand and works when the server is unreachable', async ({ context, extensionId, server, token }) => {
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
  await expect.poll(() => scripts.length).toBeGreaterThan(before);

  await dashboard.getByRole('button', { name: 'List' }).click();
  const row = dashboard.getByRole('row', { name: /Seed Company/ });
  await expect(row).toBeVisible();
  await dashboard.getByLabel('Status for Seed Company').selectOption('interviewing');
  await expect.poll(() => dashboard.evaluate(async () => {
    const { applications } = await chrome.storage.local.get('applications');
    return (applications as { company: string; status: string }[]).find((app) => app.company === 'Seed Company')?.status;
  })).toBe('interviewing');
});

test('the job drawer and resume fit load on demand and save changes', async ({ context, extensionId }) => {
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

  await drawer.getByRole('tab', { name: 'Notes & posting' }).click();
  await drawer.getByRole('textbox', { name: 'Notes', exact: true }).fill('Called the recruiter');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer).toBeHidden();
  await expect.poll(() => dashboard.evaluate(async () => {
    const { applications } = await chrome.storage.local.get('applications');
    return (applications as { id: string; notes: string }[]).find((app) => app.id === 'lazy-drawer-job')?.notes;
  })).toBe('Called the recruiter');
});

test('the profile page loads on demand from a shortcut and a deep link, and saves edits', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  const scripts = scriptRequests(dashboard);
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html#applications`);
  await expect(dashboard.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible();
  const before = scripts.length;

  await dashboard.keyboard.press('Alt+Shift+Digit2');
  await expect(dashboard.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expect(dashboard.getByLabel('First name (Vorname)')).toBeVisible();
  await expect.poll(() => scripts.length).toBeGreaterThan(before);

  await dashboard.getByLabel('First name (Vorname)').fill('Lazy');
  await expect(dashboard.getByText('Saved', { exact: true })).toBeVisible();
  await expect.poll(() => dashboard.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    return (profile as { firstName?: string }).firstName;
  })).toBe('Lazy');

  const deepLink = await context.newPage();
  await deepLink.goto(`chrome-extension://${extensionId}/dashboard.html#profile`);
  await expect(deepLink.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expect(deepLink.getByLabel('First name (Vorname)')).toHaveValue('Lazy');
});
