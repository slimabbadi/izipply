import { expect, test, turnOnSync } from './fixtures';

// The web app and the extension each show whether the other is there. The web's never-connected and stale rows
// can't happen here (global setup already used the sync token), so web/tests/extension-connection.test.ts covers them.

const headers = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });

// A job with no address matches an existing one by company and title, so each call names its own company.
async function seed(server: string, token: string, id: string, company: string, patch: { status: string; url: string }) {
  const now = Date.now();
  const response = await fetch(`${server}/api/sync`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({
      kind: 'upsert',
      job: {
        id, company, title: 'Engineer', location: '', urlKey: patch.url, source: '', notes: '', ...patch,
        appliedAt: now, createdAt: now, updatedAt: now, history: [{ status: patch.status, at: now }],
      },
    }),
  });
  expect(response.ok).toBe(true);
}

test('the extension pill says Off until sync is on, then Connected, and links to the sync settings', async ({ context, extensionId, server, token }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await expect(dashboard.locator('.sidebar .sync-pill')).toHaveText('Off');

  await turnOnSync(dashboard, server, token);
  await expect(dashboard.locator('.sidebar .sync-pill')).toHaveText('Connected');
  await expect(dashboard.locator('.sidebar .sync-pill')).toHaveAttribute('href', '#settings');

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByRole('button', { name: 'Menu' })).toBeVisible();
  await popup.getByRole('button', { name: 'Menu' }).click();
  await expect(popup.locator('.next-menu .sync-pill')).toHaveText('Connected');
});

test('the web app shows the extension synced, in the sidebar and the Settings header', async ({ page, server }) => {
  await page.goto(`${server}/settings`);
  await expect(page.locator('.sidebar .ext-conn')).toContainText('Browser extension');
  await expect(page.locator('.sidebar .ext-conn')).toContainText(/Last sync (just now|\d+ min ago|\d+ h ago)/);
  await expect(page.locator('.page-head .ext-conn')).toContainText(/Last sync/);
  await expect(page.getByRole('link', { name: 'Connect a browser' })).toHaveCount(0);
});

test('Fill this application opens the posting, and only for a job that is not sent yet and has an address', async ({ page, context, server, token }) => {
  const url = 'https://jobs.example.com/to-send';
  await seed(server, token, 'fill-saved', 'To Send Co', { status: 'saved', url });
  await page.goto(`${server}/jobs/fill-saved`);
  const fill = page.getByRole('link', { name: 'Fill this application' });
  await expect(fill).toHaveAttribute('href', url);
  await expect(fill).toHaveAttribute('target', '_blank');
  await expect(page.getByText('izipply fills it from your saved details')).toBeVisible();
  await expect(fill).toHaveAccessibleDescription('izipply fills it from your saved details');

  // The example host isn't reachable from the test, so answer it here and check the new tab lands on the posting.
  await context.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Posting</title>' }));
  const [posting] = await Promise.all([context.waitForEvent('page'), fill.click()]);
  await posting.waitForURL(url);
  await posting.close();

  await seed(server, token, 'fill-interviewing', 'Interviewing Co', { status: 'interviewing', url: 'https://jobs.example.com/interviewing' });
  await page.goto(`${server}/jobs/fill-interviewing`);
  await expect(page.getByRole('heading', { name: 'Engineer' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fill this application' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open posting' })).toBeVisible();

  await seed(server, token, 'fill-no-url', 'No Address Co', { status: 'saved', url: '' });
  await page.goto(`${server}/jobs/fill-no-url`);
  await expect(page.getByRole('heading', { name: 'Engineer' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fill this application' })).toHaveCount(0);
});
