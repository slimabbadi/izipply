import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { forget, push, server } from './sync';

const seeded: string[] = [];

async function seedAppliedJob(id: string, company: string) {
  seeded.push(id);
  const appliedAt = Date.parse('2019-03-05T09:00:00Z');
  await push({
    kind: 'upsert',
    job: {
      id, company, title: 'Senior Frontend Engineer', location: 'Köln', source: 'Company site', status: 'applied',
      appliedAt, createdAt: appliedAt, updatedAt: appliedAt + 3_600_000, notes: '',
      url: `https://jobs.example.com/${id}`, urlKey: `jobs.example.com/${id}`,
      history: [{ status: 'applied', at: appliedAt }],
    },
  });
}

test.afterEach(async () => {
  await forget(seeded.splice(0));
});

async function downloadCsv(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  const path = await download.path();
  return { name: download.suggestedFilename(), text: await readFile(path, 'utf8') };
}

test('Analytics Report opens Proof of efforts: own entries, language, local name, CSV and print sheet', async ({ page }) => {
  const run = Date.now().toString(36);
  const jobId = `efforts-job-${run}`;
  const employer = `Berliner Jobmesse ${run}`;
  const employer2 = `Messe Berlin ${run}`;
  await seedAppliedJob(jobId, 'Müller & Söhne GmbH');

  await page.goto(`${server()}/analytics`);
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await expect(page).toHaveURL(/\/analytics\/efforts/);
  await expect(page.getByRole('heading', { name: 'Proof of efforts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveAttribute('aria-current', 'page');

  // Pick a past month: the job applied that month appears in the German default sheet.
  await page.getByLabel('Month', { exact: true }).fill('2019-03');
  await page.getByRole('button', { name: 'Show month' }).click();
  await expect(page).toHaveURL(/month=2019-03/);
  const sheet = page.getByRole('region', { name: 'Eigenbemühungen' });
  await expect(sheet.getByRole('row', { name: /Müller & Söhne GmbH/ })).toContainText('05.03.2019');
  await expect(sheet.getByRole('row', { name: /Müller & Söhne GmbH/ })).toContainText('Offen');
  await expect(sheet.getByRole('row', { name: /Müller & Söhne GmbH/ })).toContainText('Company site');

  // A from/to range works too.
  await page.getByLabel('From', { exact: true }).fill('2019-03-01');
  await page.getByLabel('To', { exact: true }).fill('2019-03-31');
  await page.getByRole('button', { name: 'Show range' }).click();
  await expect(page).toHaveURL(/from=2019-03-01&to=2019-03-31/);
  await expect(sheet.getByRole('row', { name: /Müller & Söhne GmbH/ })).toBeVisible();

  // Add an own entry with a long German name; a double click saves once.
  await page.getByRole('button', { name: 'Add entry' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add entry' })).toBeVisible();
  await dialog.getByLabel('Date').fill('2019-03-07');
  await dialog.getByLabel('Kind').selectOption('fair');
  await dialog.getByLabel('Employer').fill(employer);
  await dialog.getByLabel('Position').fill('Messe für IT und Technik');
  await dialog.getByLabel('Result').fill('Gute Gespräche');
  await dialog.getByRole('button', { name: 'Add entry' }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(dialog).toBeHidden();
  await expect(sheet.getByRole('row', { name: new RegExp(employer) })).toContainText('07.03.2019');
  await expect(sheet.getByRole('row', { name: new RegExp(employer) })).toContainText('Jobmesse');
  await expect(sheet.getByRole('row', { name: new RegExp(employer) })).toContainText('Gute Gespräche');

  // Edit reuses the dialog and keeps the id, so the row updates in place.
  await page.getByRole('button', { name: `Edit ${employer}` }).click();
  await expect(dialog.getByRole('heading', { name: 'Edit entry' })).toBeVisible();
  await dialog.getByLabel('Employer').fill(employer2);
  await dialog.getByLabel('Result').fill('Zwei gute Gespräche');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(sheet.getByRole('row', { name: new RegExp(employer2) })).toContainText('Zwei gute Gespräche');
  await expect(sheet.getByRole('row', { name: new RegExp(employer) })).toHaveCount(0);

  // The sheet language switches every derived word; the own result stays as typed.
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await expect(page).toHaveURL(/lang=en/);
  const english = page.getByRole('region', { name: 'Job search efforts' });
  await expect(english.getByRole('columnheader', { name: 'Employer' })).toBeVisible();
  await expect(english.getByRole('row', { name: /Müller & Söhne GmbH/ })).toContainText('Open');
  await expect(english.getByRole('row', { name: new RegExp(employer2) })).toContainText('Job fair');

  // A name typed for the printout shows on the sheet, stays out of the server HTML and is gone after reload.
  const printName = 'Erika Mustermann';
  await page.getByLabel('Name on the printout').fill(printName);
  await expect(page.getByRole('region', { name: 'Job search efforts' })).toContainText(printName);
  const html = await (await page.request.get(page.url())).text();
  expect(html).not.toContain(printName);
  expect(page.url()).not.toContain(printName);
  await page.reload();
  await expect(page.getByLabel('Name on the printout')).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Job search efforts' })).not.toContainText(printName);

  // Download CSV uses the same rows and columns, with a UTF-8 byte order mark for spreadsheets.
  const csv = await downloadCsv(page);
  expect(csv.name).toBe('efforts-2019-03-01_2019-03-31.csv');
  expect(csv.text.startsWith('\uFEFFDate,Employer,Position,Place,How,Result\r\n')).toBe(true);
  expect(csv.text).toContain(`2019-03-05,Müller & Söhne GmbH,Senior Frontend Engineer,Köln,Company site,Open`);
  expect(csv.text).toContain(`2019-03-07,${employer2},Messe für IT und Technik,,Job fair,Zwei gute Gespräche`);

  // Delete asks for confirmation inside the dialog, focuses Cancel, and a fast double click deletes once.
  await page.getByRole('button', { name: `Delete ${employer2}` }).click();
  await expect(dialog.getByRole('heading', { name: 'Delete entry' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: `Delete ${employer2}` }).click();
  await expect(dialog).toContainText('You can’t undo this.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: new RegExp(employer2) })).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Müller & Söhne GmbH/ })).toBeVisible();

  // The print stylesheet hides the app chrome, paints black on white and keeps the table header repeated.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.topbar')).toBeHidden();
  const print = await page.evaluate(() => {
    const sheet = document.querySelector('section[aria-labelledby="efforts-sheet-title"]')!;
    const thead = sheet.querySelector('thead')!;
    const row = sheet.querySelector('tbody tr')!;
    const style = getComputedStyle(sheet);
    const cells = row.querySelectorAll('td');
    return {
      background: style.backgroundColor,
      color: style.color,
      thead: getComputedStyle(thead).display,
      rowBreak: getComputedStyle(row).breakInside,
      actions: getComputedStyle(cells[cells.length - 1]!).display,
      // Every printed cell, including its inner text, is black: offices photocopy these sheets.
      inks: [...new Set([...sheet.querySelectorAll('th, td, th *, td *')]
        .filter((el) => getComputedStyle(el).display !== 'none' && el.textContent?.trim())
        .map((el) => getComputedStyle(el).color))],
    };
  });
  expect(print.background).toBe('rgb(255, 255, 255)');
  expect(print.color).toBe('rgb(0, 0, 0)');
  expect(print.thead).toBe('table-header-group');
  expect(print.rowBreak).toBe('avoid');
  expect(print.actions).toBe('none');
  expect(print.inks).toEqual(['rgb(0, 0, 0)']);
  await page.emulateMedia({ media: 'screen' });
});

test('a bad month or range falls back to the current month, and the report fits the phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server()}/analytics/efforts?month=2026-13&from=2026-02-30&to=bad&lang=fr`);
  await expect(page.getByRole('heading', { name: 'Proof of efforts' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Eigenbemühungen' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const sheet = page.getByRole('region', { name: 'Eigenbemühungen' });
  const box = await sheet.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});
