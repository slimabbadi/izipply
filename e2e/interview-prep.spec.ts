import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { formatCalendarDay } from '../src/lib/calendar-day';
import { expect, test } from './test';
import { forget, ownerDay, seedJob as pushJob, server } from './sync';

const seeded: string[] = [];

/** Puts one applied job on the server, as a device would, with the posting text it pasted. */
async function seedJob(id: string, company: string, postingText = '') {
  seeded.push(id);
  return pushJob(id, company, { location: 'Berlin', url: `https://example.com/jobs/${id}`, postingText });
}

test.afterEach(async () => {
  await forget(seeded.splice(0));
});

const panel = (page: Page) => page.getByRole('region', { name: /^(Add posting|Edit posting|Posting) & contacts$/ });
const prep = (page: Page) => page.getByRole('region', { name: 'Interview preparation' });
const schedule = (page: Page) => page.getByRole('region', { name: 'Schedule' });

test('the posting text pasted in the extension is pulled in with a preview, then saved', async ({ page }) => {
  const posting = 'Senior Engineer\n\nWe build things. Ask about on-call.';
  const id = await seedJob('prep-shortcut', 'Shortcut Co', posting);
  await page.goto(`${server()}/jobs/${id}?tab=posting`);
  const card = panel(page);

  await card.getByRole('button', { name: 'Add details' }).click();
  await card.getByRole('button', { name: 'Use posting text from izipply' }).click();
  // The preview shows the saved text and does not touch the field until the owner chooses.
  await expect(card.getByText('We build things. Ask about on-call.')).toBeVisible();
  await expect(card.getByLabel('Description')).toHaveValue('');

  await card.getByRole('button', { name: 'Replace' }).click();
  await expect(card.getByLabel('Description')).toHaveValue(posting);
  await card.getByRole('button', { name: 'Save details' }).click();
  await expect(card.getByRole('status')).toContainText('Saved.');

  await page.reload();
  await expect(card.getByText('We build things. Ask about on-call.')).toBeVisible();
});

test('says where to paste the posting text when the extension saved none', async ({ page }) => {
  const id = await seedJob('prep-no-posting', 'No Posting Co');
  await page.goto(`${server()}/jobs/${id}?tab=posting`);

  await panel(page).getByRole('button', { name: 'Add details' }).click();
  await panel(page).getByRole('button', { name: 'Use posting text from izipply' }).click();

  await expect(panel(page)).toContainText('No posting text is saved with this job in izipply.');
  await expect(panel(page)).toContainText('open Jobs');
});

test('preparation keeps every round, exports the interview locally, and offers no export without one', async ({ page }) => {
  const id = await seedJob('prep-notes', 'Prep Co');
  await page.goto(`${server()}/jobs/${id}?tab=prep`);
  const card = prep(page);
  await card.getByRole('button', { name: 'Interview preparation' }).click();

  await expect(card).toContainText('No interview is scheduled');
  await expect(card.getByRole('button', { name: 'Export .ics' })).toHaveCount(0);

  await card.getByLabel('Notes', { exact: true }).fill('Reread the posting and the team page');
  await card.getByLabel('Questions to ask', { exact: true }).fill('Ask about on-call');
  await card.getByRole('button', { name: 'Save notes' }).click();
  await expect(card).toContainText('Reread the posting and the team page');
  await expect(page).toHaveURL(`${server()}/jobs/${id}?tab=prep`);

  await card.getByLabel('Notes', { exact: true }).fill('Second round: salary');
  await card.getByRole('button', { name: 'Save notes' }).click();
  await expect(card).toContainText('Second round: salary');
  // The first round is still there, not overwritten.
  await expect(card).toContainText('Reread the posting and the team page');

  await page.getByRole('link', { name: 'Timeline' }).click();
  await schedule(page).getByLabel('Kind').selectOption('interview');
  await schedule(page).getByLabel('When').fill('2026-12-20'); // e2e-fixed-date: fixed December day pins the .ics filename and CET offset; no relative label is asserted
  await schedule(page).getByLabel('Time of day').fill('14:30');
  await schedule(page).getByRole('button', { name: 'Schedule', exact: true }).click();
  await page.getByRole('link', { name: 'Interview prep' }).click();
  await expect(card.getByRole('button', { name: 'Export .ics' })).toBeVisible();

  await card.getByRole('button', { name: 'Export .ics' }).click();
  await expect(card.getByLabel('Event title')).toHaveValue('Interview for Engineer at Prep Co');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    card.getByRole('button', { name: 'Download .ics' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('jobfill-interview-2026-12-20.ics'); // e2e-fixed-date: fixed December day pins the .ics filename and CET offset
  const file = await readFile((await download.path())!, 'utf8');
  // 14:30 in Berlin is 13:30 UTC in December, and the file is a calendar, not a page load.
  expect(file).toContain('DTSTART:20261220T133000Z');
  expect(file).toContain('DTEND:20261220T143000Z');
  expect(file).toContain('SUMMARY:Interview for Engineer at Prep Co');
  expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
});

test('a rescheduled interview downloads with a higher SEQUENCE, also after a reload', async ({ page }) => {
  const id = await seedJob('prep-sequence', 'Sequence Co');
  await page.goto(`${server()}/jobs/${id}`);
  // Far enough ahead that the app labels both days as plain dates, never Today or Tomorrow.
  const firstDay = ownerDay(30);
  const secondDay = ownerDay(31);

  await schedule(page).getByLabel('Kind').selectOption('interview');
  await schedule(page).getByLabel('When').fill(firstDay);
  await schedule(page).getByLabel('Time of day').fill('14:30');
  await schedule(page).getByRole('button', { name: 'Schedule', exact: true }).click();
  await page.getByRole('link', { name: 'Interview prep' }).click();

  /** The revision in the file the freshly loaded page builds. */
  const sequence = async () => {
    await page.reload();
    await prep(page).getByRole('button', { name: 'Export .ics' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      prep(page).getByRole('button', { name: 'Download .ics' }).click(),
    ]);
    const file = await readFile((await download.path())!, 'utf8');
    return Number(/^SEQUENCE:(\d+)\r$/m.exec(file)?.[1]);
  };
  await expect(prep(page).getByRole('button', { name: 'Export .ics' })).toBeVisible();
  const first = await sequence();
  const firstSecond = Math.floor(Date.now() / 1000);

  // The revision counts whole seconds, so the reschedule has to land in a later one. The server runs on this clock.
  await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(firstSecond);
  await page.getByRole('link', { name: 'Timeline' }).click();
  await schedule(page).getByRole('button', { name: 'Edit' }).click();
  await schedule(page).getByLabel('Day', { exact: true }).fill(secondDay);
  await schedule(page).getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Interview prep' }).click();
  await expect(prep(page)).toContainText(formatCalendarDay(secondDay, { day: 'numeric', month: 'short' }));

  expect(await sequence()).toBeGreaterThan(first);
});

test('the templates saved on Settings fill the message on a job, with no send action', async ({ page }) => {
  const id = await seedJob('prep-templates', 'Template Co');
  await page.goto(`${server()}/settings`);
  await page.getByRole('link', { name: 'Templates' }).click();
  const templates = page.getByRole('region', { name: 'Follow-up templates' });
  const german = templates.getByRole('group').first();

  await german.getByLabel('Subject').fill('Rückfrage zu {role} bei {company}');
  await templates.getByRole('button', { name: 'Save templates' }).click();
  await expect(templates).toContainText('Saved.');

  await page.goto(`${server()}/jobs/${id}?tab=prep`);
  const card = prep(page);
  await card.getByRole('button', { name: 'Interview preparation' }).click();
  await card.getByRole('button', { name: 'Deutsch' }).click();
  await expect(card.getByLabel('Subject', { exact: true })).toHaveValue('Rückfrage zu Engineer bei Template Co');
  await expect(card.getByRole('textbox', { name: 'Message' })).toHaveValue(/Sehr geehrte Damen und Herren/);
  // The message stays an editable field; izipply offers no way to send it.
  await expect(card.getByRole('textbox', { name: 'Message' })).toBeEditable();
  await expect(card.getByRole('button', { name: /send/i })).toHaveCount(0);
});
