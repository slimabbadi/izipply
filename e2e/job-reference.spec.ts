import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

const server = () => process.env.E2E_SERVER!;
const headers = () => ({ authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' });

/** Puts one applied job on the server, as a device would. */
async function seedJob(id: string, company: string) {
  const now = Date.now();
  const response = await fetch(`${server()}/api/sync`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      kind: 'upsert',
      job: {
        id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
        appliedAt: now, createdAt: now, updatedAt: now, history: [{ status: 'applied', at: now }],
      },
    }),
  });
  expect(response.ok).toBe(true);
  return id;
}

/** The Posting & contacts panel; its title changes between the read and edit views. */
const panel = (page: Page) =>
  page.getByRole('region', { name: /^(Add posting|Edit posting|Posting) & contacts$/ });

test('posting text and contacts save, survive a reload, and clear back to nothing', async ({ page }) => {
  const id = await seedJob('reference-keep', 'Reference Co');
  await page.goto(`${server()}/jobs/${id}`);
  const card = panel(page);

  await card.getByRole('button', { name: 'Add details' }).click();
  await card.getByLabel('Description').fill('Senior Engineer\nBerlin office, hybrid.');
  await card.getByRole('button', { name: 'Add contact' }).click();
  await card.getByLabel('Contact 1 name').fill('Anna Weber');
  await card.getByLabel('Contact 1 role').fill('Recruiter');
  await card.getByLabel('Contact 1 email').fill('anna@example.de');
  await card.getByRole('button', { name: 'Save details' }).click();

  // The read view shows what was saved, with the contact's address as a mail link.
  await expect(card.getByRole('status')).toContainText('Saved.');
  await expect(card.getByText('Senior Engineer')).toBeVisible();
  await expect(card.getByText('Berlin office, hybrid.')).toBeVisible();
  await expect(card.getByRole('link', { name: 'anna@example.de' })).toHaveAttribute('href', 'mailto:anna%40example.de');

  // A reload reads the same value back from the server.
  await page.reload();
  await expect(card.getByText('Senior Engineer')).toBeVisible();
  await expect(card.getByText('Anna Weber')).toBeVisible();

  // Clearing both halves is a save too, and it also survives a reload.
  await card.getByRole('button', { name: 'Edit' }).click();
  await card.getByLabel('Description').fill('');
  await card.getByRole('button', { name: 'Remove contact 1' }).click();
  await card.getByRole('button', { name: 'Save details' }).click();
  await page.reload();
  await expect(card.getByRole('button', { name: 'Add details' })).toBeVisible();
  await expect(card).toContainText('Paste the posting and add the people you talk to.');
  await expect(card.locator('a[href^="mailto:"]')).toHaveCount(0);
});

test('requirements parse from the synced posting and persist, and the resume never leaves the browser', async ({ page }) => {
  const id = `details-fit-${Date.now()}`;
  const now = Date.now();
  const response = await fetch(`${server()}/api/sync`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      kind: 'upsert',
      job: {
        id, company: 'Fit Co', title: 'Platform Engineer', location: 'Berlin', url: '', urlKey: '', source: '', status: 'saved',
        notes: '', createdAt: now, updatedAt: now, history: [{ status: 'saved', at: now }],
        postingText: 'Requirements:\n- TypeScript and React\n- Kubernetes in production\n\nYour tasks:\n- Maintain our Terraform setup',
        companyMeta: { workMode: 'Hybrid', salary: '€70k' },
      },
    }),
  });
  expect(response.ok).toBe(true);

  const sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''} ${JSON.stringify(request.headers())}`));
  await page.goto(`${server()}/jobs/${id}`);
  await expect(page.getByRole('list', { name: 'Terms' })).toContainText('Hybrid');

  const lists = page.getByRole('region', { name: 'Requirements and tasks' });
  await lists.getByRole('button', { name: 'Parse from posting text' }).click();
  await expect(lists.getByRole('list', { name: /^Requirements/ })).toContainText('Kubernetes in production');
  await lists.getByLabel('New task').fill('Review changes');
  await lists.getByRole('button', { name: 'Add task' }).click();
  await expect(lists.getByRole('list', { name: /^Tasks/ })).toContainText('Review changes');

  const fit = page.getByRole('region', { name: 'Resume fit' });
  await fit.getByRole('button', { name: 'Add resume text' }).click();
  await fit.getByLabel('Resume text').fill('TypeScript, React and Kubernetes. PRIVATE-RESUME-MARKER');
  await expect(fit.getByRole('meter', { name: 'Resume fit score' })).toBeVisible();

  // A reload reads the lists from the server and the resume from this browser.
  await page.reload();
  await expect(lists.getByRole('list', { name: /^Tasks/ })).toContainText('Maintain our Terraform setup');
  await expect(lists.getByRole('list', { name: /^Tasks/ })).toContainText('Review changes');
  await expect(fit.getByRole('meter', { name: 'Resume fit score' })).toBeVisible();
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((request) => request.includes('PRIVATE-RESUME-MARKER'))).toEqual([]);
});
