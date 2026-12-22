import type { Page } from '@playwright/test';
import { expect, pullAllChanges, test } from './fixtures';

// Pairing against the real server, database and extension. Requests made from this file come from their own
// made-up addresses, so the per-address limit never counts the extension's own, and a test can fail a code on purpose.
let caller = 0;
const asCaller = () => ({ 'cf-connecting-ip': `203.0.113.${(caller += 1)}`, 'content-type': 'application/json' });

const exchange = (server: string, code: string) =>
  fetch(`${server}/api/pair`, { method: 'POST', headers: asCaller(), body: JSON.stringify({ code }) });

/** From the web app's Settings, makes a code for a device and returns it as shown. */
async function createCode(page: Page, server: string, deviceName: string) {
  // The old anchor still opens Connection and brings the device tokens section into view.
  await page.goto(`${server}/settings#devices-h`);
  await expect(page.getByRole('link', { name: 'Connection' })).toHaveAttribute('aria-current', 'page');
  await page.getByLabel('Device name').first().fill(deviceName);
  await page.getByRole('button', { name: /^Create (a new )?code$/ }).click();
  const code = page.getByRole('img', { name: /^One-time code / });
  await expect(code).toBeVisible();
  return (await code.textContent())!.trim();
}

test('Settings restores the tab for an old connection link through browser history', async ({ page, server }) => {
  await page.goto(`${server}/settings#devices-h`);
  const connection = page.getByRole('link', { name: 'Connection', exact: true });
  const sorting = page.getByRole('link', { name: 'Sorting', exact: true });
  const tokens = page.getByRole('heading', { name: 'Device tokens' });
  await expect(connection).toHaveAttribute('aria-current', 'page');
  await expect(tokens).toBeVisible();
  await sorting.click();
  await expect(page).toHaveURL(/\?tab=sorting$/);
  await expect(tokens).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/settings#devices-h$/);
  await expect(connection).toHaveAttribute('aria-current', 'page');
  await expect(tokens).toBeVisible();

  await page.goForward();
  await expect(sorting).toHaveAttribute('aria-current', 'page');
  await expect(tokens).toBeHidden();
});

test('pairs a browser with a one-time code, shows it on the web, and cannot be replayed', async ({ context, extensionId, server }) => {
  const web = await context.newPage();
  const code = await createCode(web, server, 'E2E laptop');
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  await expect(web.getByText('Server address')).toBeVisible();
  await expect(web.getByText(server, { exact: true })).toBeVisible();
  await expect(web.getByText(/Waiting for your browser/)).toBeVisible();

  // The extension's welcome page offers both ways in, and the code gets this browser connected.
  const welcome = await context.newPage();
  await welcome.goto(`chrome-extension://${extensionId}/dashboard.html#welcome`);
  await expect(welcome.getByRole('heading', { level: 1, name: 'Welcome to izipply' })).toBeVisible();
  await expect(welcome.getByRole('heading', { name: 'Use locally' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Agree and connect' }).click();
  await welcome.getByLabel('Server URL').fill(server);
  // A wrong code first: the answer says nothing about why, and the right one still works after it.
  await welcome.getByLabel('One-time code').fill('ZZZZ-ZZZZ');
  await welcome.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(welcome.getByRole('alert')).toContainText('That code didn’t work');
  await welcome.getByLabel('One-time code').fill(code.toLowerCase());
  await welcome.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(welcome.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();

  // The web page notices without a reload, and lists the new device.
  await expect(web.getByText('E2E laptop connected')).toBeVisible();
  await expect(web.getByRole('button', { name: 'Revoke token for E2E laptop' })).toBeVisible();

  // The extension is syncing with the token it was given: it never saw one typed.
  await welcome.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(welcome.getByText(/Last synced/)).toBeVisible();
  await expect(welcome.getByLabel('Server URL')).toHaveValue(server);
  await expect.poll(async () => (await pullAllChanges(server, process.env.E2E_TOKEN!)).length).toBeGreaterThan(0);

  // The code is spent.
  expect((await exchange(server, code)).status).toBe(401);
});

test('refuses a second exchange of one code, however many arrive at once, and a page-origin request', async ({ context, server }) => {
  const web = await context.newPage();
  const code = await createCode(web, server, 'Concurrent');

  const fromAWebPage = await fetch(`${server}/api/pair`, {
    method: 'POST',
    headers: { ...asCaller(), origin: 'https://evil.example' },
    body: JSON.stringify({ code }),
  });
  expect(fromAWebPage.status).toBe(403);

  const answers = await Promise.all(Array.from({ length: 6 }, () => exchange(server, code)));
  expect(answers.map((response) => response.status).sort()).toEqual([200, 401, 401, 401, 401, 401]);
  const winner = answers.find((response) => response.status === 200)!;
  const { token } = await winner.json() as { token: string };
  // A paired token is a sync token and nothing more.
  expect((await fetch(`${server}/api/sync`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  expect((await fetch(`${server}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
});

test('ends a code after a few wrong guesses, and says so on the web page', async ({ context, server }) => {
  const web = await context.newPage();
  const code = await createCode(web, server, 'Guessed at');
  for (let guess = 0; guess < 5; guess += 1) expect((await exchange(server, 'ZZZZ-ZZZZ')).status).toBe(401);
  expect((await exchange(server, code)).status).toBe(401);
  await expect(web.getByText('Too many wrong tries ended this code. Create a new one.')).toBeVisible();

  // A new code works, so the owner is never stuck.
  await web.getByRole('button', { name: 'Create a new code' }).click();
  await expect(web.getByRole('img', { name: /^One-time code / })).toBeVisible();
});

test('still turns sync on with a pasted device token, as older extensions do', async ({ context, extensionId, server, token }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html#settings`);
  await dashboard.getByLabel('Server URL').fill(server);
  await dashboard.getByLabel('Device token').fill(token);
  await dashboard.getByRole('button', { name: 'Test connection' }).click();
  await expect(dashboard.getByText('Connection works.')).toBeVisible();
  await dashboard.getByRole('button', { name: 'Turn on sync' }).click();
  await expect(dashboard.getByText(/Last synced/)).toBeVisible();
});
