import { readFile } from 'node:fs/promises';
import { expect, test } from './test';

const server = () => process.env.E2E_SERVER!;

/** A date before the analytics specs' 2019 ranges, so imported jobs never change their counts. */
const APPLIED = '2019-01-05';

test('spreadsheet import reviews, rejects and writes a file', async ({ page }) => {
  const run = Date.now().toString(36);
  const applied = `CSV Applied ${run}`;
  const saved = `CSV Saved ${run}`;
  const cancelled = `CSV Cancelled ${run}`;
  const csv = [
    'Company,Role,Status,Applied,Source,Tags,Favourite',
    `${applied},Engineer,Applied,${APPLIED},LinkedIn,"Frontend, Berlin",yes`,
    ',,,2019-01-05,,,',
    `${saved},Designer,,,,Backend,yes`,
  ].join('\n');

  await page.goto(`${server()}/settings`);
  await page.getByRole('link', { name: 'Export & data' }).click();
  await page.waitForLoadState('networkidle');
  const picker = () => page.locator('input[type=file][accept*="csv"]');
  const search = () => page.getByRole('searchbox', { name: 'Search jobs' });

  // The template downloads with the column names the importer maps automatically.
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download a template' }).click(),
  ]);
  expect(template.suggestedFilename()).toBe('izipply-import-template.csv');
  const templateText = await readFile(await template.path(), 'utf8');
  expect(templateText.split('\r\n')[0]).toBe('company,title,location,status,applied,source,url,notes,salary,arrangement,tags,favourite');
  expect(templateText).toContain('Example Company GmbH');

  // A chosen file is only previewed, and Cancel leaves the board untouched.
  await picker().setInputFiles({
    name: 'cancelled.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`Company,Role\n${cancelled},Engineer\n`),
  });
  await expect(page.getByText('1 row', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByRole('heading', { name: '1 job is ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Choose spreadsheet (CSV)' })).toBeVisible();

  // The real file: one malformed row is reported and the other two are imported together.
  await picker().setInputFiles({ name: 'jobs.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('3 rows', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Company' })).toHaveValue('0');
  await page.getByRole('button', { name: 'Preview import' }).click();
  const summary = page.getByRole('heading', { name: '2 jobs are ready' });
  await expect(summary).toBeVisible();
  await expect(page.getByText(/1 rejected/)).toBeVisible();
  await expect(page.getByText('Rejected rows (1)')).toBeVisible();

  // The dry run belongs to the setting it was made with; toggling asks for a new one.
  await page.getByRole('checkbox', { name: /Keep the status/ }).check();
  await expect(summary).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(summary).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 jobs' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added 2 jobs.' })).toBeVisible();

  // Both landed on the board; the applied one kept its status and the other stayed saved.
  await page.goto(`${server()}/board`);
  await page.waitForLoadState('networkidle');
  await search().fill(applied);
  await expect(page.getByText(applied).first()).toBeVisible();
  const appliedColumn = page.getByRole('region', { name: 'Applied', exact: true });
  await expect(appliedColumn.getByText(applied)).toBeVisible();
  await expect(page.getByText('Frontend')).toBeVisible();

  await search().fill(saved);
  await expect(page.getByText(saved).first()).toBeVisible();
  const sendingColumn = page.getByRole('region', { name: 'To send', exact: true });
  const savedCard = sendingColumn.getByText(saved);
  await expect(savedCard).toBeVisible();

  // The imported tag and favourite survive a normal save from the job page's form.
  const href = await sendingColumn.getByRole('link').filter({ hasText: saved }).getAttribute('href');
  await page.goto(`${server()}${href}`);
  await expect(page.locator('.job-meta')).toContainText('Favourite');
  await expect(page.locator('.job-meta')).toContainText('Backend');
  // Company autocomplete offers names already on the board, on the job page and on Add job.
  await expect(page.locator(`datalist#jobfill-companies option[value="CSV Applied ${run}"]`)).toHaveCount(1);
  await page.getByRole('link', { name: 'Details', exact: true }).click();
  const form = page.locator('.job-form');
  await expect(form).toBeVisible();
  await form.getByLabel('Notes').fill('Edited after import');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form.getByRole('status')).toContainText('Saved.');
  await expect(page.locator('.job-meta')).toContainText('Favourite');
  await expect(page.locator('.job-meta')).toContainText('Backend');

  await page.goto(`${server()}/jobs/new`);
  await expect(page.getByLabel('Company')).toHaveAttribute('list', 'jobfill-companies');
  await expect(page.locator(`datalist#jobfill-companies option[value="${saved}"]`)).toHaveCount(1);

  // The cancelled file was never written.
  await page.goto(`${server()}/board`);
  await page.waitForLoadState('networkidle');
  await search().fill(cancelled);
  await expect(page.getByText(cancelled)).toHaveCount(0);
  await expect(page.getByText(/No jobs match/)).toBeVisible();
});
