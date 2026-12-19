import type { Page } from '@playwright/test';
import { expect, test } from './test';
import { pullAllChanges } from './fixtures';

const server = () => process.env.E2E_SERVER!;
const headers = () => ({ authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' });

const application = (id: string, company: string, updatedAt = Date.now()) => ({
  id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: 'Trash notes',
  appliedAt: updatedAt, createdAt: updatedAt, updatedAt, history: [{ status: 'applied', at: updatedAt }],
});

async function push(mutation: unknown) {
  const response = await fetch(`${server()}/api/sync`, { method: 'POST', headers: headers(), body: JSON.stringify(mutation) });
  const answer = await response.text();
  expect(response.ok, `${response.status} ${answer}`).toBe(true);
  return JSON.parse(answer) as Promise<{ kind: string; id?: string }>;
}

/** Deletes the job from its page, accepting the confirmation, and waits for Trash to open. */
async function deleteFromJobPage(page: Page, id: string) {
  await page.goto(`${server()}/jobs/${id}?tab=details`);
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('90 days');
    dialog.accept().catch((error) => console.error('Could not accept the dialog:', error));
  });
  await expect(page.getByRole('heading', { name: 'Edit details' })).toBeVisible();
  await expect(page.locator('.job-form')).toBeVisible();
  await page.getByRole('button', { name: 'Delete job' }).click();
  await expect(page.getByRole('heading', { name: /^Trash/ })).toBeVisible();
}

test('a deleted job waits in Trash with its countdown, and Restore brings it back', async ({ page }) => {
  await push({ kind: 'upsert', job: application('trash-restore', 'Restore Trash Co') });
  await deleteFromJobPage(page, 'trash-restore');

  const card = page.getByRole('region', { name: 'Restore Trash Co' });
  await expect(card).toContainText('Deleted permanently in 90 days.');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Restore Trash Co is back on the board.')).toBeVisible();

  await page.goto(`${server()}/jobs/trash-restore`);
  await expect(page.getByRole('heading', { name: 'Engineer', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Restore Trash Co');
});

test('Delete forever erases the job, and no device can bring it back', async ({ page }) => {
  await push({ kind: 'upsert', job: application('trash-forever', 'Forever Trash Co') });
  await deleteFromJobPage(page, 'trash-forever');

  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Delete Forever Trash Co forever');
    dialog.accept().catch((error) => console.error('Could not accept the dialog:', error));
  });
  await page.getByRole('region', { name: 'Forever Trash Co' }).getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.getByText('Forever Trash Co is deleted forever.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Forever Trash Co' })).toHaveCount(0);

  // Another device that still holds the job, and edited it later, is told to drop it.
  expect(await push({ kind: 'upsert', job: application('trash-forever', 'Forever Trash Co', Date.now() + 60_000) }))
    .toEqual({ kind: 'delete', id: 'trash-forever' });
  const changes = await pullAllChanges(server(), process.env.E2E_TOKEN!);
  expect(changes.filter((change) => (change.id ?? change.job?.id) === 'trash-forever').map((change) => change.kind)).toEqual(['delete']);
  await page.goto(`${server()}/jobs/trash-forever`);
  await expect(page.getByText('The job may have been deleted.')).toBeVisible();
});
