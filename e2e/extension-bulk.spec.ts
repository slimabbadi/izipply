import type { Page } from '@playwright/test';
import { expect, loseServer, openJobs, pullAllChanges, regainServer, test, turnOnSync } from './fixtures';
import { forget } from './sync';

async function addJob(dashboard: Page, company: string) {
  await dashboard.getByRole('button', { name: 'Add job' }).click();
  const drawer = dashboard.getByRole('dialog', { name: 'Add a job' });
  await drawer.getByLabel('Company').fill(company);
  await drawer.getByLabel('Role').fill('Bulk Engineer');
  await drawer.getByRole('button', { name: 'Add job' }).click();
  await expect(drawer).toBeHidden();
}

/** What the server holds for the jobs of these companies, so the test checks the sync, not the screen. */
async function serverStatuses(server: string, token: string, companies: string[]) {
  const changes = await pullAllChanges(server, token);
  return Object.fromEntries(companies.map((name) => [name, changes.findLast((c) => c.job?.company === name)?.job?.status]));
}

/** Soft-deletes any server jobs created for these companies so later specs start from a clean DB. */
async function forgetCompanies(server: string, token: string, companies: string[]) {
  const changes = await pullAllChanges(server, token);
  const ids = [...new Set(companies
    .map((name) => changes.findLast((c) => c.job?.company === name)?.job?.id)
    .filter((id): id is string => Boolean(id)))];
  if (ids.length) await forget(ids);
}

test('jobs moved together while the server is out of reach are sent once it is back, and undo goes through the queue', async ({ context, extensionId, server, token }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await turnOnSync(dashboard, server, token);
  await openJobs(dashboard);

  const companies = ['Bulk Extension One', 'Bulk Extension Two'];
  try {
    for (const company of companies) await addJob(dashboard, company);
    await expect.poll(() => serverStatuses(server, token, companies)).toEqual({ 'Bulk Extension One': 'applied', 'Bulk Extension Two': 'applied' });

    // With the server answering, the compact list has no bulk actions: the web board owns them. Offline, the full list returns.
    await loseServer(dashboard);
    await dashboard.getByRole('button', { name: 'List' }).click();
    await dashboard.getByLabel('Search jobs').fill('Bulk Extension');
    await dashboard.getByLabel('Select Bulk Extension One').check();
    await dashboard.getByLabel('Select Bulk Extension Two').click({ modifiers: ['Shift'] });
    await expect(dashboard.getByText('2 selected')).toBeVisible();

    await dashboard.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(dashboard.getByText('2 jobs moved to Interviewing.')).toBeVisible();
    await dashboard.getByRole('button', { name: 'Undo' }).click();
    await expect(dashboard.getByText('Moved 2 jobs back.')).toBeVisible();
    await dashboard.getByLabel('Select Bulk Extension One').check();
    await dashboard.getByLabel('Select Bulk Extension Two').click({ modifiers: ['Shift'] });
    await expect(dashboard.getByText('2 selected')).toBeVisible();
    await dashboard.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(dashboard.getByText('2 jobs moved to Interviewing.')).toBeVisible();
    expect(await serverStatuses(server, token, companies)).toEqual({ 'Bulk Extension One': 'applied', 'Bulk Extension Two': 'applied' });

    await regainServer(dashboard);
    await expect.poll(() => serverStatuses(server, token, companies)).toEqual({ 'Bulk Extension One': 'interviewing', 'Bulk Extension Two': 'interviewing' });
  } finally {
    await forgetCompanies(server, token, companies);
  }
});

test('jobs deleted together while the server is out of reach are deleted on it once it is back, and undo brings them back', async ({ context, extensionId, server, token }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await turnOnSync(dashboard, server, token);
  await openJobs(dashboard);

  const companies = ['Bulk Delete One', 'Bulk Delete Two'];
  try {
    for (const company of companies) await addJob(dashboard, company);
    await expect.poll(() => serverStatuses(server, token, companies)).toEqual({ 'Bulk Delete One': 'applied', 'Bulk Delete Two': 'applied' });

    await loseServer(dashboard);
    await dashboard.getByRole('button', { name: 'List' }).click();
    await dashboard.getByLabel('Search jobs').fill('Bulk Delete');
    await dashboard.getByLabel('Select all shown jobs').check();
    dashboard.on('dialog', (dialog) => { dialog.accept().catch((error) => console.error('Could not accept the dialog:', error)); });
    await dashboard.getByRole('button', { name: 'Delete 2' }).click();
    await expect(dashboard.getByText('2 jobs deleted.')).toBeVisible();
    await dashboard.getByRole('button', { name: 'Undo' }).click();
    await expect(dashboard.getByText('Brought back 2 jobs.')).toBeVisible();
    await dashboard.getByLabel('Select all shown jobs').check();
    await dashboard.getByRole('button', { name: 'Delete 2' }).click();
    await expect(dashboard.getByText('2 jobs deleted.')).toBeVisible();

    await regainServer(dashboard);
    await expect.poll(() => serverStatuses(server, token, companies)).toEqual({ 'Bulk Delete One': undefined, 'Bulk Delete Two': undefined });
  } finally {
    await forgetCompanies(server, token, companies);
  }
});

test('saved extension filters and sorting survive reload and select only matching jobs', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await openJobs(dashboard);
  await dashboard.getByRole('button', { name: 'List' }).click();
  for (const company of ['Viewco Zebra', 'Viewco Alpha', 'Unrelated']) await addJob(dashboard, company);

  await dashboard.getByLabel('Search jobs').fill('Viewco');
  await expect(dashboard.getByText('2 of 3 jobs')).toBeVisible();
  await dashboard.getByRole('button', { name: 'Filters', exact: true }).click();
  await dashboard.getByRole('checkbox', { name: 'Applied', exact: true }).check();
  await dashboard.getByLabel('Date range').selectOption('7d');
  await dashboard.getByLabel('Sort jobs').selectOption('company');
  await expect(dashboard.getByRole('button', { name: 'Remove Sort: Company A–Z' })).toBeVisible();

  await dashboard.reload();
  await expect(dashboard.getByLabel('Search jobs')).toHaveValue('Viewco');
  await expect(dashboard.getByLabel('Sort jobs')).toHaveValue('company');
  await expect(dashboard.getByRole('button', { name: 'Remove Applied date: Last 7 days' })).toBeVisible();
  await expect(dashboard.getByLabel('Select Unrelated')).toHaveCount(0);
  await expect(dashboard.getByRole('row').nth(1)).toContainText('Viewco Alpha');
  await dashboard.getByLabel('Select all shown jobs').check();
  await expect(dashboard.getByText('2 selected')).toBeVisible();
  await dashboard.getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(dashboard.getByLabel('Select Unrelated')).not.toBeChecked();
  await expect(dashboard.getByText('2 selected')).toBeVisible();
});
