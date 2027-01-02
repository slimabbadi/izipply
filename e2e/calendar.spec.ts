import { expect, test } from './test';
import { forget, ownerDay, seedJob as pushJob, server } from './sync';

const seeded: string[] = [];

/** Puts one applied job on the server, as a device would. */
async function seedJob(id: string, company: string, status = 'applied') {
  seeded.push(id);
  return pushJob(id, company, { status, history: [{ status: 'applied', at: Date.now() - 86_400_000 }, ...(status === 'applied' ? [] : [{ status, at: Date.now() - 3600_000 }])] });
}

test.afterEach(async () => {
  await forget(seeded.splice(0));
});

const dayButton = (page: import('@playwright/test').Page, day: string) => {
  const short = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
    .format(new Date(`${day}T12:00:00Z`));
  return page.getByRole('button', { name: `Add an entry on ${short}` });
};

test('adds, edits and deletes an own entry, filters the types and keeps the view in the URL', async ({ page }) => {
  const id = await seedJob('calendar-own', 'Calendar Co');
  const day = ownerDay(1);
  const title = 'Career fair on the river';
  const title2 = 'Networking call';

  await page.goto(`${server()}/calendar?date=${day}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Calendar' }).first()).toBeVisible();
  // First load does not steal focus onto the header Add entry button.
  await expect(page.getByRole('button', { name: 'Add entry', exact: true })).not.toBeFocused();

  // The header's primary Add entry opens the dialog with the day filled in.
  await dayButton(page, day).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add entry' })).toBeVisible();
  await dialog.getByLabel('Type').selectOption('mine');
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Day').fill(day);
  await dialog.getByLabel('Time (optional)').fill('10:15');
  await dialog.getByLabel('Notes').fill('Bring printed CVs');
  await dialog.getByRole('button', { name: 'Add entry' }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(dialog).toBeHidden();

  const pill = page.getByRole('button', { name: new RegExp(title) });
  await expect(pill).toHaveCount(1);
  await expect(pill).toBeVisible();
  await expect(pill).toContainText('10:15');
  await expect(page.getByRole('button', { name: new RegExp('Applied') }).first()).toBeVisible();

  // Clicking opens details; Edit reuses the dialog and saves.
  await pill.click();
  await expect(dialog.getByRole('heading', { name: title })).toBeVisible();
  await expect(dialog).toContainText('Bring printed CVs');
  await dialog.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog.getByRole('heading', { name: 'Edit entry' })).toBeVisible();
  await dialog.getByLabel('Title').fill(title2);
  await dialog.getByLabel('Day').fill(day);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toContainText('10:15');
  await expect(page.getByRole('button', { name: new RegExp(title) })).toHaveCount(0);

  // The type filter lives in the URL: hide My entries and the pill goes; show it again.
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByRole('checkbox', { name: 'My entries' }).uncheck();
  await expect(page).toHaveURL(/f=/);
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toHaveCount(0);
  // Closed, the button still says that something is hidden. Escape gives it the keyboard back.
  const filter = page.getByRole('button', { name: 'Filter, 1 of 7 hidden' });
  await expect(filter).toHaveText('1 hidden');
  await filter.click();
  await page.getByRole('checkbox', { name: 'My entries' }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter' })).toBeFocused();
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toBeVisible();

  // View switch and month navigation live in the URL, so reload and back work.
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toBeVisible();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(page.getByRole('button', { name: 'Previous week' })).toBeVisible();
  const nextWeek = new Date(new Date(`${day}T12:00:00Z`).getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${nextWeek}`));
  await page.goBack();
  await expect(page).toHaveURL(/view=week/);
  await page.goBack();
  await expect(page).toHaveURL(/view=list/);

  // Delete asks for confirmation inside the dialog, and a fast double click deletes once.
  await page.getByRole('button', { name: new RegExp(title2) }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toContainText('You can’t undo this.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: new RegExp(title2) })).toHaveCount(0);

  // Bad URL params fall back to the current month instead of breaking.
  await page.goto(`${server()}/calendar?view=decade&date=2026-02-30&f=bogus`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp('Applied') }).first()).toBeVisible();
  expect(id).toBeTruthy();
});

test('a scheduled item syncs with its job page, is shown done, and dialog errors keep what was typed', async ({ page }) => {
  const id = await seedJob('calendar-sync', 'Schedule Sync Co');
  const day = ownerDay(2);

  // Scheduling on the job page shows up on the calendar with no extra step.
  await page.goto(`${server()}/jobs/${id}`);
  const schedule = page.getByRole('region', { name: 'Schedule' });
  await schedule.getByLabel('Kind').selectOption('interview');
  await schedule.getByLabel('When').fill(day);
  await schedule.getByLabel('Time of day').fill('14:30');
  await schedule.getByLabel('Notes', { exact: true }).fill('Panel round');
  await schedule.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(schedule.getByRole('status')).toContainText('Scheduled.');

  await page.goto(`${server()}/calendar?date=${day}`);
  const interview = page.getByRole('button', { name: /Interview · Schedule Sync Co/ }).first();
  await expect(interview).toBeVisible();
  await expect(interview).toContainText('14:30');

  // An interview without a time is refused in the dialog, and the note stays in place.
  await dayButton(page, day).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption('interview');
  await dialog.getByLabel('Job').selectOption(id);
  await dialog.getByLabel('Day').fill(day);
  await dialog.getByLabel('Notes').fill('Keep this note');
  await dialog.getByRole('button', { name: 'Add entry' }).click();
  await expect(dialog.getByRole('alert')).toContainText('An interview needs a time of day.');
  await expect(dialog.getByLabel('Notes')).toHaveValue('Keep this note');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  // Marking it done here takes it off Today and shows Done on the job page.
  await interview.click();
  await expect(dialog.getByRole('heading', { name: 'Interview' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(dialog.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  await page.goto(`${server()}/jobs/${id}`);
  await expect(schedule.getByText(/^Done · /)).toBeVisible();
  await expect(schedule.getByRole('button', { name: 'Reopen' })).toBeVisible();

  await page.goto(`${server()}/`);
  await expect(page.getByRole('region', { name: /Due soon/ }).getByRole('link', { name: /Schedule Sync Co/ })).toHaveCount(0);

  // Reopen from the calendar, then delete from the calendar; the job's own schedule follows.
  await page.goto(`${server()}/calendar?date=${day}`);
  await page.getByRole('button', { name: /^Interview · Schedule Sync Co.*Done$/ }).first().click();
  await dialog.getByRole('button', { name: 'Reopen' }).click();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toContainText('You can’t undo this.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goto(`${server()}/jobs/${id}`);
  await expect(schedule).toContainText('Nothing scheduled yet.');
});

test('fast month clicks and filter toggles keep every change and resync on Back and Forward', async ({ page }) => {
  await page.goto(`${server()}/calendar?date=2025-01-15`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('January 2025');

  // Two clicks before the first navigation lands move two months, not one.
  await page.getByRole('button', { name: 'Next month' }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(page).toHaveURL(/date=2025-03-15/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('March 2025');

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page).toHaveURL(/date=2025-04-15/);
  await page.goBack();
  await expect(page).toHaveURL(/date=2025-03-15/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('March 2025');
  await page.goForward();
  await expect(page).toHaveURL(/date=2025-04-15/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('April 2025');

  // Two filter toggles in the same tick both stick.
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.evaluate(() => {
    const labels = [...document.querySelectorAll('[aria-label="Show on the calendar"] label')];
    const clickNamed = (name: string) => labels.find((candidate) => candidate.textContent?.trim() === name)?.querySelector('input')?.click();
    clickNamed('My entries');
    clickNamed('Emails');
  });
  await expect.poll(async () => new URL(page.url()).searchParams.get('f'))
    .toBe('applied,status,interview,follow-up,deadline');
  await expect(page.getByRole('checkbox', { name: 'My entries' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Emails' })).not.toBeChecked();

  await page.goBack();
  await expect.poll(async () => new URL(page.url()).searchParams.get('f')).toBeNull();
  await expect(page.getByRole('checkbox', { name: 'My entries' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Emails' })).toBeChecked();
});

test('a slow or replaced month change never shows one month over another, and dialogs still open', async ({ page }) => {
  const id = await seedJob('calendar-slow', 'Slow Month Co');
  const heading = page.getByRole('heading', { level: 1 });
  await page.goto(`${server()}/calendar?view=list&date=2025-01-15`);
  await expect(heading).toHaveText('January 2025');
  await page.getByRole('button', { name: 'Add entry', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption('follow-up');
  await dialog.getByLabel('Job').selectOption(id);
  await dialog.getByRole('button', { name: 'Add entry' }).click();
  await expect(dialog).toBeHidden();
  const entry = page.getByRole('button', { name: /Slow Month Co/ });
  await expect(entry).toBeVisible();

  // Hold every answer for February, so the change stays in flight.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/date=2025-02-15/, async (route) => {
    await held;
    await route.continue();
  });
  const requested = page.waitForRequest(/date=2025-02-15/);
  await page.getByRole('button', { name: 'Next month' }).click();
  await requested;
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  await expect(heading).toHaveText('January 2025');
  await expect(entry).toBeVisible();

  // Going back to where the page already is replaces the change without new props.
  await page.getByRole('button', { name: 'Previous month' }).click();
  release();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(heading).toHaveText('January 2025');
  await page.getByRole('button', { name: 'Add entry', exact: true }).first().click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(heading).toHaveText('February 2025');
  await expect(entry).toHaveCount(0);
});

test('a filter or month change that lands late keeps a new entry the owner is typing', async ({ page }) => {
  await page.goto(`${server()}/calendar?date=2025-01-15`);
  const dialog = page.getByRole('dialog');
  for (const change of [
    { role: 'checkbox', name: 'Emails', request: /[?&]f=/ },
    { role: 'button', name: 'Next month', request: /date=2025-02-15/ },
  ] as const) {
    if (change.role === 'checkbox') await page.getByRole('button', { name: 'Filter' }).click();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(change.request, async (route) => {
      await held;
      await route.continue();
    });
    const requested = page.waitForRequest(change.request);
    await page.getByRole(change.role, { name: change.name, exact: true }).click();
    await requested;
    await page.getByRole('button', { name: 'Add entry', exact: true }).first().click();
    await dialog.getByLabel('Type').selectOption('mine');
    await dialog.getByLabel('Title').fill('Half-typed title');
    release();
    await expect(page).toHaveURL(change.request);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(dialog.getByLabel('Title')).toHaveValue('Half-typed title');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.unroute(change.request);
  }
});

test('closes a detail or edit dialog when the range changes with Back', async ({ page }) => {
  const day = ownerDay(4);
  const title = 'Back button note';
  await page.goto(`${server()}/calendar?date=${day}`);
  await dayButton(page, day).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption('mine');
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Day').fill(day);
  await dialog.getByRole('button', { name: 'Add entry' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page).toHaveURL(/date=/);
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${day}`));
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await expect(dialog.getByRole('heading', { name: title })).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Entry not found')).toHaveCount(0);

  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`date=${day}`));
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await dialog.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog.getByRole('heading', { name: 'Edit entry' })).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Entry not found')).toHaveCount(0);
});

test('the month grid fits a 390px phone with dots and a selected day list', async ({ page }) => {
  const id = await seedJob('calendar-phone', 'Phone Co');
  const day = ownerDay(0);
  const fullDay = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(`${day}T12:00:00Z`));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server()}/calendar`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await expect(page.getByRole('button', { name: fullDay })).toBeVisible();
  await page.getByRole('button', { name: fullDay, exact: true }).click();
  const selected = page.getByRole('region', { name: fullDay });
  await expect(selected).toBeVisible();
  await expect(selected).toContainText('Applied');
  await expect(selected).toContainText('Phone Co');

  // Selecting a day lists its entries under the grid and its add control still opens the dialog on that day.
  await selected.getByRole('button', { name: /^Add an entry on / }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Day')).toHaveValue(day);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(id).toBeTruthy();
});

test('the calendar stays compact beside the sidebar and keeps week dates and dot counts on one line', async ({ page }) => {
  for (const suffix of ['a', 'b', 'c', 'd']) await seedJob(`calendar-dots-${suffix}`, `Dotco ${suffix.toUpperCase()}`);
  const day = ownerDay(0);
  const fullDay = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(`${day}T12:00:00Z`));

  // At 900px the sidebar leaves only about 590px for the page, so the month grid keeps its phone
  // dots and selected-day list instead of squeezing pills into 80px columns.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${server()}/calendar?date=${day}`);
  await expect(page.getByRole('region', { name: fullDay })).toBeVisible();

  // The week's stacked day headers keep the weekday and date on one line.
  await page.goto(`${server()}/calendar?view=week&date=${day}`);
  const week = await page.evaluate(() => {
    const lines = (node: Node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set([...range.getClientRects()]
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => Math.round(rect.top / 4))).size;
    };
    const dates = [...document.querySelectorAll('button[aria-label]')]
      .filter((button) => /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /.test(button.getAttribute('aria-label') ?? ''));
    return {
      count: dates.length,
      wrapped: dates.flatMap((button) => [...button.children].some((child) => lines(child) > 1) ? [button.getAttribute('aria-label') ?? ''] : []),
    };
  });
  expect(week.count).toBeGreaterThanOrEqual(7);
  expect(week.wrapped).toEqual([]);

  // At 320px the month's "+N" counts stay on one line beside their dots.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`${server()}/calendar?date=${day}`);
  const dots = await page.evaluate(() => {
    const lines = (node: Node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set([...range.getClientRects()]
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => Math.round(rect.top / 4))).size;
    };
    const counts = [...document.querySelectorAll('[role="grid"] span')].filter((span) => /^\+\d+$/.test(span.textContent?.trim() ?? ''));
    return { count: counts.length, wrapped: counts.filter((span) => lines(span) > 1).map((span) => span.textContent?.trim()) };
  });
  expect(dots.count).toBeGreaterThan(0);
  expect(dots.wrapped).toEqual([]);
});
