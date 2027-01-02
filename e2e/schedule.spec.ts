import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './test';
import { pullAllChanges } from './fixtures';
import { forget, ownerDay, push, seedJob as pushJob, server } from './sync';

const seeded: string[] = [];

/** A fresh job id per attempt, so a retry or repeated run never lands on the previous attempt's soft-deleted job. */
const attemptId = (testInfo: TestInfo, base: string) => `${base}-${testInfo.repeatEachIndex}-${testInfo.retry}`;

/** Puts one applied job on the server, as a device would. */
async function seedJob(id: string, company: string) {
  seeded.push(id);
  return pushJob(id, company);
}

test.afterEach(async () => {
  await forget(seeded.splice(0));
});

test('Timeline leads with history beside schedule, and the schedule disclosure works by keyboard', async ({ page }, testInfo) => {
  const id = await seedJob(attemptId(testInfo, 'activity-layout'), 'Activity layout company');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${server()}/jobs/${id}`);
  const history = page.getByRole('region', { name: 'What’s happened' });
  const schedule = page.getByRole('region', { name: 'Schedule' });
  const toggle = schedule.getByRole('button', { name: 'Schedule section' });

  await expect(page.getByRole('link', { name: 'Timeline', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(history).toBeVisible();
  await expect(schedule).toBeVisible();
  expect((await history.boundingBox())!.x).toBeLessThan((await schedule.boundingBox())!.x);
  await toggle.focus();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(schedule.getByLabel('Kind')).toBeHidden();
  await toggle.press('Enter');
  await expect(schedule.getByLabel('Kind')).toBeVisible();

  await page.getByRole('link', { name: 'Details', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Company and role' })).toBeVisible();
  await expect(history).toBeHidden();

  await page.getByRole('link', { name: 'Timeline', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await history.boundingBox())!.y).toBeLessThan((await schedule.boundingBox())!.y);
});

/** What the server holds for a job, so a test checks what was saved, not just what is drawn. */
async function serverStatus(id: string) {
  const changes = await pullAllChanges(server(), process.env.E2E_TOKEN!);
  return changes.find((c) => c.job?.id === id)?.job?.status;
}

/** Schedules one item on a job's page with the add form. */
async function scheduleItem(page: Page, kind: string, day: string, notes: string, time?: string) {
  const form = page.getByRole('region', { name: 'Schedule' });
  await form.getByLabel('Kind').selectOption(kind);
  if (time !== undefined) await form.getByLabel('Time of day').fill(time);
  await form.getByLabel('When').fill(day);
  if (notes) await form.getByLabel('Notes', { exact: true }).fill(notes);
  await form.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Scheduled.');
}

/** Home's rows for scheduled items, soonest first. */
const scheduleOnHome = (page: Page) => page.getByRole('region', { name: /Due soon/ }).getByRole('listitem');

test('a follow-up lands on Home, leaves when it is done, and comes back on reopen', async ({ page }, testInfo) => {
  const id = await seedJob(attemptId(testInfo, 'schedule-followup'), 'Followup Co');
  await page.goto(`${server()}/jobs/${id}`);
  await scheduleItem(page, 'Follow-up', ownerDay(0), 'Ask about the video task');

  await page.goto(`${server()}/`);
  const row = scheduleOnHome(page).filter({ hasText: 'Followup Co' });
  await expect(row).toContainText('Follow-up');
  await expect(row).toContainText('Today');
  await row.getByRole('link', { name: 'Followup Co' }).click();

  // Completing is the owner's act, and it never touches the job's status.
  const jobPage = page.getByRole('region', { name: 'Schedule' });
  await jobPage.getByRole('button', { name: 'Done' }).click();
  await expect(jobPage.getByText(/Done · /)).toBeVisible();
  await page.goto(`${server()}/`);
  await expect(row).toHaveCount(0);
  expect(await serverStatus(id)).toBe('applied');

  await page.goto(`${server()}/jobs/${id}`);
  const schedule = page.getByRole('region', { name: 'Schedule' });
  await schedule.getByRole('button', { name: 'Reopen' }).click();
  // Wait for the server action to land and the reopened state to render before navigating away.
  await expect(schedule.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await expect(schedule.getByText(/^Done · /)).toBeHidden();
  await page.goto(`${server()}/`);
  // Home finishes it too, for good.
  await row.getByRole('button', { name: 'Done: Follow-up, Followup Co' }).click();
  await expect(row.getByRole('button', { name: 'Undo: Follow-up, Followup Co' })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
  expect(await serverStatus(id)).toBe('applied');
});

test('a follow-up from a waiting row opens prefilled and is saved only when confirmed', async ({ page }, testInfo) => {
  const id = attemptId(testInfo, 'schedule-quick-followup');
  seeded.push(id);
  const sent = Date.now() - 20 * 86_400_000;
  await push({ kind: 'upsert', job: {
    id, company: 'Quickfollow Co', title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
    appliedAt: sent, createdAt: sent, updatedAt: Date.now(), history: [{ status: 'applied', at: sent }],
  } });
  await page.goto(`${server()}/`);

  const row = page.getByRole('region', { name: /Waiting to hear/ }).getByRole('listitem').filter({ hasText: 'Quickfollow Co' });
  const scheduled = scheduleOnHome(page).filter({ hasText: 'Quickfollow Co' });
  const followUp = row.getByRole('button', { name: 'Follow up with Quickfollow Co' });
  await followUp.click();

  // The message is for now and the reminder for a week on; nothing is saved yet.
  const form = row.locator('form');
  await expect(row.getByRole('button', { name: 'Copy message' })).toBeVisible();
  await expect(form.getByLabel('Remind me on')).toHaveValue(ownerDay(7));
  await expect(scheduled).toHaveCount(0);

  // Closing the form without confirming schedules nothing.
  await followUp.click();
  await expect(form).toHaveCount(0);
  await expect(scheduled).toHaveCount(0);

  await followUp.click();
  await form.getByLabel('Note', { exact: true }).fill('Nudge about the next step');
  await form.getByRole('button', { name: 'Add follow-up' }).click();

  // Planned, it moves from Waiting to hear to Due soon; the job itself is exactly where it was.
  await expect(scheduled).toContainText('Follow-up');
  await expect(row).toHaveCount(0);
  expect(await serverStatus(id)).toBe('applied');
  await page.goto(`${server()}/jobs/${id}`);
  await expect(page.getByRole('region', { name: 'Schedule' })).toContainText('Nudge about the next step');
});

test('an interview keeps its time of day, and rescheduling into the past makes it overdue on Home', async ({ page }, testInfo) => {
  const id = await seedJob(attemptId(testInfo, 'schedule-interview'), 'Interview Co');
  await page.goto(`${server()}/jobs/${id}`);
  await scheduleItem(page, 'Interview', ownerDay(3), 'Panel with the team', '14:30');

  await page.goto(`${server()}/`);
  const onHome = scheduleOnHome(page).filter({ hasText: 'Interview Co' });
  await expect(onHome).toContainText('14:30');
  // It is still ahead, so there is nothing to finish yet.
  await expect(onHome.getByRole('button', { name: /^Done/ })).toHaveCount(0);

  // Reschedule into the past: the item needs the owner, so Home says so in amber.
  await page.goto(`${server()}/jobs/${id}`);
  const row = page.getByRole('region', { name: 'Schedule' }).getByRole('listitem');
  await row.getByRole('button', { name: 'Edit' }).click();
  await row.getByLabel('Day', { exact: true }).fill(ownerDay(-3));
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row).toContainText('Interview at 14:30');
  await expect(row).toContainText('3 days overdue');
  await expect(row).toHaveAttribute('data-over');

  await page.goto(`${server()}/`);
  await expect(onHome).toContainText('3 days overdue');
  await expect(onHome.getByRole('button', { name: /^Done/ })).toBeVisible();
  // Nothing here decided anything for the owner.
  expect(await serverStatus(id)).toBe('applied');
});

test('deleting a scheduled item asks first', async ({ page }, testInfo) => {
  const id = await seedJob(attemptId(testInfo, 'schedule-delete'), 'Deadline Co');
  await page.goto(`${server()}/jobs/${id}`);
  await scheduleItem(page, 'Application deadline', ownerDay(1), 'Closes after this');

  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Application deadline');
    dialog.accept().catch((error) => console.error('Could not accept the dialog:', error));
  });
  await page.getByRole('region', { name: 'Schedule' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('region', { name: 'Schedule' })).toContainText('Nothing scheduled yet.');

  await page.goto(`${server()}/`);
  // The job itself stays applied; only its schedule is gone from Home.
  await expect(scheduleOnHome(page).filter({ hasText: 'Deadline Co' })).toHaveCount(0);
  expect(await serverStatus(id)).toBe('applied');
});

test('a closed job keeps its schedule on its page, but Home stops asking for it', async ({ page }, testInfo) => {
  const id = await seedJob(attemptId(testInfo, 'schedule-closed'), 'Closed Co');
  await page.goto(`${server()}/jobs/${id}`);
  await scheduleItem(page, 'Follow-up', ownerDay(0), 'While the job was open');
  await push({ kind: 'status', id, status: 'rejected', updatedAt: Date.now() + 60_000 });

  await page.goto(`${server()}/`);
  // The schedule no longer asks for anything; the rejected job is not on Home either way.
  await expect(scheduleOnHome(page).filter({ hasText: 'Closed Co' })).toHaveCount(0);

  await page.goto(`${server()}/jobs/${id}`);
  const schedule = page.getByRole('region', { name: 'Schedule' });
  await expect(schedule).toContainText('This job is closed, so these no longer appear on Home.');
  await expect(schedule.getByText('While the job was open')).toBeVisible();
});
