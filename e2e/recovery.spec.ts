import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { expect as baseExpect, test as baseTest } from '@playwright/test';
import { expect, openJobs, pullAllChanges, test as extensionTest, turnOnSync } from './fixtures';
import { forget, push, server } from './sync';

const run = promisify(execFile);
const root = new URL('..', import.meta.url).pathname;

async function seedJob(id: string, company: string, title = 'Engineer', at = Date.now() - 7 * 86_400_000) {
  await push({
    kind: 'upsert',
    job: {
      id, company, title, location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
      appliedAt: at, createdAt: at, updatedAt: at, history: [{ status: 'applied', at }],
    },
  });
}

const lastJob = async (id: string) =>
  (await pullAllChanges(server(), process.env.E2E_TOKEN!)).findLast((change) => change.job?.id === id)?.job;

const mailRows = (args: string[]) => run('pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-emails.ts', ...args], {
  cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL },
});

async function addJob(dashboard: Page, company: string, title = 'Recovery Engineer') {
  await dashboard.getByRole('button', { name: 'Add job' }).click();
  const drawer = dashboard.getByRole('dialog', { name: 'Add a job' });
  await drawer.getByLabel('Company').fill(company);
  await drawer.getByLabel('Role').fill(title);
  await drawer.getByRole('button', { name: 'Add job' }).click();
  await expect(drawer).toBeHidden();
}

baseTest('undo on the job page takes back the status and its timeline entry, once', async ({ page }) => {
  const id = 'recovery-undo';
  await seedJob(id, 'Undo Recovery Co');
  try {
    await page.goto(`${server()}/jobs/${id}`);
    await page.getByRole('button', { name: 'Interviewing', exact: true }).click();
    await expect(page.getByText('Moved to Interviewing.')).toBeVisible();
    await expect(page.getByText('back to Applied')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Applied', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.timeline li').filter({ hasText: 'Interviewing' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    await expect.poll(async () => (await lastJob(id))?.status).toBe('applied');
    await expect.poll(async () => (await lastJob(id))?.history?.map((entry) => entry.status) ?? []).toEqual(['applied']);
  } finally {
    await forget([id]);
  }
});

baseTest('the add form names a similar job, clears it on change, and keeps typed fields after a failed submit', async ({ page }) => {
  const id = 'recovery-similar';
  await seedJob(id, 'Similar Recovery Co', 'Designer');
  try {
    await page.goto(`${server()}/jobs/new`);
    await page.getByLabel('Company').fill('Similar Recovery Co');
    await page.getByLabel('Role').fill('Designer');
    await baseExpect(page.getByText(/You already track Similar Recovery Co — Designer/)).toBeVisible();
    await baseExpect(page.getByRole('button', { name: 'Add anyway' })).toBeVisible();
    await baseExpect(page.locator('input[name="duplicate"]')).toHaveCount(1);

    // A different pair is not the saved job: the notice and its continue-anyway marker go at once.
    await page.getByLabel('Role').fill('Engineer');
    await baseExpect(page.getByRole('button', { name: 'Add job' })).toBeVisible();
    await baseExpect(page.locator('input[name="duplicate"]')).toHaveCount(0);
    await page.getByLabel('Role').fill('Designer');
    await baseExpect(page.getByText(/You already track Similar Recovery Co — Designer/)).toBeVisible();

    // A failed submit keeps everything typed.
    await page.getByLabel('Link to the posting').fill('ftp://example.com/job');
    await page.getByLabel('Location').fill('Berlin');
    await page.getByLabel('Notes').fill('Keep these notes');
    await page.getByRole('button', { name: 'Add anyway' }).click();
    await baseExpect(page.getByText('Check the link. It should start with https://')).toBeVisible();
    await baseExpect(page.getByLabel('Link to the posting')).toHaveValue('ftp://example.com/job');
    await baseExpect(page.getByLabel('Location')).toHaveValue('Berlin');
    await baseExpect(page.getByLabel('Notes')).toHaveValue('Keep these notes');
    await baseExpect(page.getByLabel('Company')).toHaveValue('Similar Recovery Co');
    await baseExpect(page.getByLabel('Role')).toHaveValue('Designer');
  } finally {
    await forget([id]);
  }
});

baseTest('ignored mail restores from Settings, filing itself under a job already on the board', async ({ page }) => {
  const id = 'recovery-filed';
  await seedJob(id, 'Filedco', 'Developer');
  const mail = [
    { id: 'recovery-ignored-new', subject: 'Your application at Nowhere', kind: 'received', state: 'ignored', company: 'Nowhere', role: 'Developer' },
    { id: 'recovery-ignored-filed', subject: 'Filedco | Your application', kind: 'rejected', state: 'ignored', company: 'Filedco', role: 'Developer' },
  ];
  await mailRows([JSON.stringify(mail)]);
  try {
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    await baseExpect(page.getByRole('heading', { name: 'Ignored mail' })).toBeVisible();
    await page.getByRole('button', { name: 'Restore Nowhere' }).click();
    await page.getByRole('button', { name: 'Restore Filedco' }).click();
    await baseExpect(page.getByRole('heading', { name: 'Ignored mail' })).toHaveCount(0);

    // Not on the board: back in Found for the owner.
    await page.goto(server());
    await baseExpect(page.getByText('Nowhere').first()).toBeVisible();

    // On the board already: filed under it, and the rejection moves the job forward.
    await page.goto(`${server()}/jobs/${id}`);
    await baseExpect(page.getByRole('button', { name: 'Rejected', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await baseExpect(page.getByText('Filedco | Your application')).toBeVisible();
  } finally {
    await mailRows(['--delete', JSON.stringify(mail.map((entry) => entry.id))]);
    await forget([id]);
  }
});

extensionTest('standalone extension undo reverses the status and its history locally without sync', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await addJob(dashboard, 'Standalone Undo Co', 'Local Engineer');
  await dashboard.getByRole('button', { name: 'List' }).click();
  await dashboard.getByLabel('Status for Standalone Undo Co').selectOption('interviewing');
  await expect(dashboard.getByText('Standalone Undo Co moved to Interviewing. Undo back to Applied.')).toBeVisible();
  await dashboard.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dashboard.getByText('Standalone Undo Co is back in Applied.')).toBeVisible();
  await expect(dashboard.getByLabel('Status for Standalone Undo Co')).toHaveValue('applied');
  expect(await dashboard.evaluate(async () => (await chrome.storage.local.get('syncState')).syncState)).toBeUndefined();
});

extensionTest('extension undo sends the exact marker, and the server reverts the status and history', async ({ context, extensionId, server: api, token }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await turnOnSync(dashboard, api, token);
  await openJobs(dashboard);

  await addJob(dashboard, 'Recovery Extension Co');
  const statusOnServer = async () =>
    (await pullAllChanges(api, token)).findLast((change) => change.job?.company === 'Recovery Extension Co')?.job;
  await expect.poll(async () => (await statusOnServer())?.status).toBe('applied');

  await dashboard.getByRole('button', { name: 'Recovery Extension Co', exact: true }).click();
  const drawer = dashboard.getByRole('dialog', { name: 'Recovery Extension Co' });
  await drawer.getByRole('combobox').first().selectOption('interviewing');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer).toBeHidden();
  await expect(dashboard.getByText('Recovery Extension Co moved to Interviewing. Undo back to Applied.')).toBeVisible();
  await expect.poll(async () => (await statusOnServer())?.status).toBe('interviewing');

  await dashboard.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dashboard.getByText('Recovery Extension Co is back in Applied.')).toBeVisible();
  await expect.poll(async () => (await statusOnServer())?.status).toBe('applied');
  await expect.poll(async () => (await statusOnServer())?.history?.map((entry) => entry.status) ?? []).toEqual(['applied']);
});

extensionTest('the extension shows Undo for a web status change after sync, and takes it back', async ({ context, extensionId, server: api, token }) => {
  const dashboard = await context.newPage();
  const id = 'recovery-web-undo';
  const savedAt = Date.now() - 7 * 86_400_000;
  const appliedAt = Date.now() - 2 * 86_400_000;
  await push({
    kind: 'upsert',
    job: {
      id, company: 'Switched On Web Co', title: 'Engineer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', appliedAt, createdAt: savedAt, updatedAt: appliedAt,
      history: [{ status: 'saved', at: savedAt }, { status: 'applied', at: appliedAt }],
    },
  });
  try {
    await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
    await turnOnSync(dashboard, api, token);
    await openJobs(dashboard);
    await dashboard.getByRole('button', { name: 'Switched On Web Co', exact: true }).click();
    const drawer = dashboard.getByRole('dialog', { name: 'Switched On Web Co' });
    await expect(drawer.getByText('Moved to Applied.')).toBeVisible();
    await expect(drawer.getByText('back to Saved')).toBeVisible();
    await drawer.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(dashboard.getByText('Switched On Web Co is back in Saved.')).toBeVisible();
    const statusOnServer = async () =>
      (await pullAllChanges(api, token)).findLast((change) => change.job?.id === id)?.job;
    await expect.poll(async () => (await statusOnServer())?.status).toBe('saved');
    await expect.poll(async () => (await statusOnServer())?.history?.map((entry) => entry.status) ?? []).toEqual(['saved']);
  } finally {
    await forget([id]);
  }
});

extensionTest('the extension warns before saving an edit that would duplicate another saved job', async ({ context, extensionId }) => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await addJob(dashboard, 'Warn Recovery Co', 'First Role');
  await addJob(dashboard, 'Warn Recovery Co', 'Second Role');

  await dashboard.locator('.card', { hasText: 'Second Role' }).click();
  const drawer = dashboard.getByRole('dialog', { name: 'Warn Recovery Co' });
  await drawer.getByLabel('Role').fill('First Role');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer.getByText(/Saving would track it twice/)).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Save anyway' })).toBeVisible();
  await drawer.getByRole('button', { name: 'Save anyway' }).click();
  await expect(drawer).toBeHidden();
});
