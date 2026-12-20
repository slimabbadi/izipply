import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from './test';
import type { Page } from '@playwright/test';
import { forgetJobs } from './db';
import { pullAllChanges } from './fixtures';
import { forget, headers, ownerDay, push, server } from './sync';

/** Soft-deletes a large batch of seeded jobs in one write, so the 20 MB import test stays quick. */
const forgetMany = (ids: string[]) => forgetJobs(ids);

async function download(page: Page, link: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: link }).click()]);
  const path = await file.path();
  return { name: file.suggestedFilename(), path, text: await readFile(path, 'utf8') };
}

const APPLIED = Date.UTC(2026, 10, 3, 9);
const ADDED = Date.UTC(2026, 10, 1, 9);
test('Settings downloads the owner’s jobs as JSON and CSV, without deleted jobs or other data', async ({ page }) => {
  const keptId = `export-kept-${crypto.randomUUID()}`;
  const removedId = `export-removed-${crypto.randomUUID()}`;
  const kept = {
    id: keptId, company: 'Müller & Söhne, GmbH', title: '=Engineer', location: 'Köln',
    url: `https://jobs.example.com/${keptId}`, urlKey: `jobs.example.com/${keptId}`,
    source: 'e2e', status: 'interviewing', notes: 'Said "hi", then\nwaited',
    salary: '', arrangement: null, tags: [], favourite: false,
    appliedAt: APPLIED, createdAt: ADDED, updatedAt: APPLIED + 1000,
    history: [{ status: 'applied', at: APPLIED }, { status: 'interviewing', at: APPLIED + 1000 }],
  };
  const removed = {
    ...kept, id: removedId, company: 'Removedco', url: `https://jobs.example.com/${removedId}`,
    urlKey: `jobs.example.com/${removedId}`, history: [{ status: 'applied', at: APPLIED }],
  };
  await push({ kind: 'upsert', job: kept });
  await push({ kind: 'upsert', job: removed });
  await push({ kind: 'delete', id: removed.id, updatedAt: Date.now() + 60_000 });
  try {
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const today = new Date().toISOString().slice(0, 10);

    const json = await download(page, 'Download JSON');
    expect(json.name).toBe(`jobfill-jobs-${today}.json`);
    const data = JSON.parse(json.text);
    expect(Object.keys(data).sort()).toEqual(['applications', 'calendarEntries', 'effortEntries', 'exportedAt', 'format', 'version']);
    expect(data).toMatchObject({ format: 'jobfill-jobs', version: 5 });
    expect(Array.isArray(data.calendarEntries)).toBe(true);
    expect(Array.isArray(data.effortEntries)).toBe(true);
    expect(new Date(data.exportedAt).toISOString()).toBe(data.exportedAt);
    const jobs = data.applications as { id: string; company: string }[];
    // Other tests share this database, so look only at the jobs this one made.
    expect(jobs.find((job) => job.id === kept.id)).toEqual(kept);
    expect(jobs.map((job) => job.id)).not.toContain(removed.id);
    expect(json.text).not.toContain('Removedco');

    const csv = await download(page, 'Download spreadsheet (CSV)');
    expect(csv.name).toBe(`jobfill-jobs-${today}.csv`);
    expect(csv.text.startsWith('﻿Company,Title,Location,Status,Applied,Added,Source,URL,Notes\r\n')).toBe(true);
    // Umlauts survive, a leading = is neutralised, and commas, quotes and line breaks are quoted.
    expect(csv.text).toContain(
      `"Müller & Söhne, GmbH",'=Engineer,Köln,Interviewing,2026-11-03,2026-11-01,e2e,${kept.url},"Said ""hi"", then\nwaited"`, // e2e-fixed-date: fixed export fixture dates, not compared with the clock
    );
    expect(csv.text).not.toContain('Removedco');
  } finally {
    await forget([kept.id, removed.id]);
  }
});

test('an export imports back through Settings, posting text, contacts and schedule included', async ({ page }) => {
  const job = {
    id: 'export-roundtrip', company: 'Roundtrip Co', title: 'Engineer', location: '', url: 'https://jobs.example.com/roundtrip',
    urlKey: 'jobs.example.com/roundtrip', source: 'e2e', status: 'applied', notes: '',
    appliedAt: APPLIED, createdAt: ADDED, updatedAt: APPLIED,
    history: [{ status: 'applied', at: APPLIED }],
  };
  const schedule = () => page.getByRole('region', { name: 'Schedule' });
  const card = () => page.getByRole('region', { name: /^(Add posting|Edit posting|Posting) & contacts$/ });

  await push({ kind: 'upsert', job });
  try {
    // The owner gives the job posting text, a contact and one finished follow-up, all through the UI.
    await page.goto(`${server()}/jobs/${job.id}?tab=posting`);
    await card().getByRole('button', { name: 'Add details' }).click();
    await card().getByLabel('Description').fill('Roundtrip posting\nTwo lines.');
    await card().getByRole('button', { name: 'Add contact' }).click();
    await card().getByLabel('Contact 1 name').fill('Anna Weber');
    await card().getByLabel('Contact 1 email').fill('anna@example.de');
    await card().getByRole('button', { name: 'Save details' }).click();
    await expect(card().getByRole('status')).toContainText('Saved.');

    await page.getByRole('link', { name: 'Timeline', exact: true }).click();
    const day = ownerDay(2);
    await schedule().getByLabel('Kind').selectOption('Follow-up');
    await schedule().getByLabel('When').fill(day);
    await schedule().getByLabel('Notes', { exact: true }).fill('Send the writing sample');
    await schedule().getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(schedule().getByRole('status')).toContainText('Scheduled.');
    await schedule().getByRole('button', { name: 'Done' }).click();
    await expect(schedule().getByText(/^Done · /)).toBeVisible();

    // The exported file carries all of it.
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const json = await download(page, 'Download JSON');
    const exported = (JSON.parse(json.text).applications as { id: string }[]).find((entry) => entry.id === job.id) as typeof job & {
      reference: { description: string; contacts: { name: string; email: string }[] };
      activities: { kind: string; day: string; notes: string; completedAt: number | null }[];
    };
    expect(exported.reference).toEqual({
      description: 'Roundtrip posting\nTwo lines.',
      contacts: [{ name: 'Anna Weber', role: '', email: 'anna@example.de' }],
    });
    expect(exported.activities).toEqual([
      { kind: 'follow-up', day, time: null, notes: 'Send the writing sample', completedAt: expect.any(Number) },
    ]);

    // Both halves are cleared on the job, so the import has something to bring back.
    await page.goto(`${server()}/jobs/${job.id}?tab=posting`);
    await card().getByRole('button', { name: 'Edit' }).click();
    await card().getByLabel('Description').fill('');
    await card().getByRole('button', { name: 'Remove contact 1' }).click();
    await card().getByRole('button', { name: 'Save details' }).click();
    await expect(card().getByRole('status')).toContainText('Saved.');
    await page.getByRole('link', { name: 'Timeline', exact: true }).click();
    page.once('dialog', (dialog) => { dialog.accept().catch((error) => console.error('Could not accept the dialog:', error)); });
    await schedule().getByRole('button', { name: 'Delete' }).click();
    await expect(schedule()).toContainText('Nothing scheduled yet.');

    // The same file, imported through Settings, fills in only what is missing.
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const chooser = page.getByLabel('Choose backup file');
    // The input's change handler attaches when React hydrates; a file set before that is silently ignored.
    await expect.poll(() => chooser.evaluate((input) => Object.keys(input).some((key) => key.startsWith('__reactProps')))).toBe(true);
    await chooser.setInputFiles(json.path);
    await expect(page.getByRole('status').filter({ hasText: /already here/ })).toContainText(
      'Posting details, schedule and preparation were added where they were missing, for 1 of',
    );

    await page.goto(`${server()}/jobs/${job.id}?tab=posting`);
    await expect(card().getByText('Roundtrip posting')).toBeVisible();
    await expect(card().getByRole('link', { name: 'anna@example.de' })).toHaveAttribute('href', 'mailto:anna%40example.de');
    await page.getByRole('link', { name: 'Timeline', exact: true }).click();
    await expect(schedule().getByText('Send the writing sample')).toBeVisible();
    // The follow-up is still finished, not back on Today asking for work.
    await expect(schedule().getByText(/^Done · /)).toBeVisible();
    await expect(schedule().getByRole('button', { name: 'Reopen' })).toBeVisible();
  } finally {
    await forget([job.id]);
  }
});

test('a job export over 1 MB imports back through Settings', async ({ page }) => {
  const run = crypto.randomUUID();
  const ids = Array.from({ length: 30 }, (_, i) => `large-export-${run}-${i}`);
  const now = Date.now();
  const notes = 'n'.repeat(20_000);
  const postingText = 'p'.repeat(20_000);
  const files = ids.map((id, i) => ({
    id, company: `Large Export ${i}`, title: 'Engineer', location: '', url: `https://jobs.example.com/${id}`,
    urlKey: `jobs.example.com/${id}`, source: 'e2e', status: 'applied', notes, postingText, requirements: ['Own the queue'],
    appliedAt: now, createdAt: now, updatedAt: now, history: [{ status: 'applied', at: now }],
  }));
  const onServer = async (id: string) => (await pullAllChanges(server(), process.env.E2E_TOKEN!))
    .findLast((change) => change.job?.id === id)?.job;
  try {
    for (const job of files) await push({ kind: 'upsert', job });
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const json = await download(page, 'Download JSON');
    expect(Buffer.byteLength(json.text)).toBeGreaterThan(1024 * 1024);

    // An emptied list is filled back from the file. Cleared posting text is not: that is the owner's own
    // clear, which an import never overwrites (web/tests/data/).
    const cleared = files[0]!;
    await push({ kind: 'upsert', job: { ...cleared, requirements: [], updatedAt: now + 10_000 } });
    expect((await onServer(cleared.id))?.requirements).toEqual([]);

    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const chooser = page.getByLabel('Choose backup file');
    await expect.poll(() => chooser.evaluate((input) => Object.keys(input).some((key) => key.startsWith('__reactProps')))).toBe(true);
    await chooser.setInputFiles(json.path);
    await expect(page.locator('.file-status')).toContainText('for 1 of');
    await expect.poll(async () => (await onServer(cleared.id))?.requirements).toEqual(['Own the queue']);
  } finally {
    await forget(ids);
  }
});

test('an extension backup sends only the job keys, not the profile, resume or answers', async ({ page }, testInfo) => {
  const job = {
    id: `privacy-import-${crypto.randomUUID()}`, company: 'Private Co', title: 'Engineer', location: '',
    url: '', urlKey: '', source: 'e2e', status: 'applied', notes: '', appliedAt: 1_800_000_000_000,
    createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000, history: [{ status: 'applied', at: 1_800_000_000_000 }],
  };
  const backup = {
    format: 'jobfill-backup', version: 1, exportedAt: new Date().toISOString(),
    profile: { firstName: 'PROFILE-MARKER', email: 'PROFILE-MARKER@example.test' },
    resume: { name: 'RESUME-MARKER', dataUrl: 'data:application/pdf;base64,RESUME-BYTES-MARKER' },
    coverLetter: { name: 'COVER-MARKER' },
    resumeText: 'RESUME-TEXT-MARKER',
    answers: [{ id: 'ANSWER-ID-MARKER', question: 'ANSWER-QUESTION-MARKER', answer: 'ANSWER-VALUE-MARKER' }],
    settings: { dailyGoal: 5 },
    applications: [job],
  };
  const file = testInfo.outputPath('extension-backup.json');
  await writeFile(file, JSON.stringify(backup));
  let sent = '';
  await page.route('**/api/import', async (route) => {
    sent = route.request().postData() ?? '';
    await route.continue();
  });
  try {
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const chooser = page.getByLabel('Choose backup file');
    await expect.poll(() => chooser.evaluate((input) => Object.keys(input).some((key) => key.startsWith('__reactProps')))).toBe(true);
    await chooser.setInputFiles(file);
    await expect(page.locator('.file-status')).toContainText('Added 1 job.');
    expect(sent).not.toMatch(/MARKER/);
    const body = JSON.parse(sent);
    expect(Object.keys(body).sort()).toEqual(['applications', 'calendarEntries', 'effortEntries', 'format', 'templates']);
    expect(body).toEqual({
      format: 'jobfill-backup', applications: [job], templates: null, calendarEntries: [], effortEntries: [],
    });
    expect((await pullAllChanges(server(), process.env.E2E_TOKEN!)).findLast((change) => change.job?.id === job.id)?.job?.company)
      .toBe('Private Co');
  } finally {
    await page.unroute('**/api/import');
    await forget([job.id]);
  }
});

test('a 20 MB backup imports through the real server', async ({ page }, testInfo) => {
  const run = crypto.randomUUID();
  const count = 525;
  const ids = Array.from({ length: count }, (_, i) => `large-import-${run}-${i}`);
  const now = Date.now();
  const notes = 'n'.repeat(20_000);
  const postingText = 'p'.repeat(20_000);
  const body = JSON.stringify({
    format: 'jobfill-jobs',
    version: 4,
    exportedAt: new Date(now).toISOString(),
    applications: ids.map((id, i) => ({
      id, company: `Large Import ${i}`, title: 'Engineer', location: '', url: `https://jobs.example.com/${id}`,
      urlKey: `jobs.example.com/${id}`, source: 'e2e', status: 'applied', notes, postingText,
      appliedAt: now, createdAt: now, updatedAt: now, history: [{ status: 'applied', at: now }],
    })),
    calendarEntries: [],
  });
  expect(Buffer.byteLength(body)).toBeGreaterThan(20_000_000);
  const file = testInfo.outputPath('large-backup.json');
  await writeFile(file, body);
  try {
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const chooser = page.getByLabel('Choose backup file');
    await expect.poll(() => chooser.evaluate((input) => Object.keys(input).some((key) => key.startsWith('__reactProps')))).toBe(true);
    await chooser.setInputFiles(file);
    await expect(page.locator('.file-status')).toContainText(`Added ${count} jobs.`, { timeout: 30_000 });
    await page.goto(`${server()}/jobs/${ids[0]}`);
    const head = page.getByRole('heading', { level: 1, name: 'Engineer' });
    await expect(head).toBeVisible();
    await expect(head.locator('xpath=..')).toContainText('Large Import 0');
  } finally {
    await forgetMany(ids);
  }
});

test('Settings import says clearly when a file is damaged, too large or can’t reach the server', async ({ page }) => {
  const chooser = async () => {
    await page.goto(`${server()}/settings`);
    await page.getByRole('link', { name: 'Export & data' }).click();
    const input = page.getByLabel('Choose backup file');
    await expect.poll(() => input.evaluate((node) => Object.keys(node).some((key) => key.startsWith('__reactProps')))).toBe(true);
    return input;
  };

  await (await chooser()).setInputFiles({
    name: 'damaged.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'jobfill-jobs',
      applications: [{ id: 'bad-time', company: 'Acme', title: 'Engineer', status: 'applied', createdAt: 1e20, updatedAt: 1, history: [] }],
    })),
  });
  await expect(page.locator('.file-status')).toHaveText('The job list in this backup is damaged, so nothing was imported.');

  await (await chooser()).setInputFiles({
    name: 'huge.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'jobfill-jobs',
      applications: [{ id: 'huge-job', notes: 'n'.repeat(25 * 1024 * 1024) }],
    })),
  });
  await expect(page.locator('.file-status')).toHaveText('This file is too large. The limit is 25 MB, so nothing was imported.');

  await page.route('**/api/import', (route) => route.abort());
  try {
    await (await chooser()).setInputFiles({
      name: 'valid.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'jobfill-jobs', applications: [] })),
    });
    await expect(page.locator('.file-status')).toHaveText('The file couldn’t be imported. Check your connection and try again.');
  } finally {
    await page.unroute('**/api/import');
  }
});

test('an accent picked on Settings shows at once, by keyboard too, is stored on the server and is on the page before it hydrates', async ({ page }) => {
  const accentOnServer = async () => (await (await fetch(`${server()}/api/sync?cursor=0`, { headers: headers() })).json()).accent;
  // A known start, whatever an earlier attempt left. A never-picked colour is covered by web/tests/accent.test.ts.
  await push({ kind: 'accent', accent: 'teal', updatedAt: Date.now() });
  await page.goto(`${server()}/settings`);
  const root = page.locator('html');
  const radio = (name: string) => page.getByRole('group', { name: 'Accent colour' }).getByRole('radio', { name });
  const accent = () => root.evaluate((node) => getComputedStyle(node).getPropertyValue('--accent').trim());
  const markFill = () => page.locator('.sidebar .wordmark .brand-lockup-mark').evaluate((node) => getComputedStyle(node).fill);
  await expect(radio('Teal')).toBeChecked();
  expect(await accent()).toBe('#56ceb7');
  expect(await markFill()).toBe('rgb(86, 206, 183)');

  await radio('Rose').check();
  await expect(root).toHaveAttribute('data-accent', 'rose');
  expect(await accent()).toBe('#f77aa9');
  // The pick is the owner's setting now, so the extension reads it from the next pull.
  await expect.poll(async () => (await accentOnServer())?.value).toBe('rose');
  expect(await markFill()).toBe('rgb(247, 122, 169)');

  // Arrow keys move through the group and pick as they go; the chip shows the focus ring.
  await radio('Rose').press('ArrowLeft');
  await expect(radio('Orchid')).toBeFocused();
  await expect(radio('Orchid')).toBeChecked();
  await expect(root).toHaveAttribute('data-accent', 'orchid');
  expect(await radio('Orchid').evaluate((input) => getComputedStyle(input.parentElement!).outlineStyle)).toBe('solid');
  await expect.poll(async () => (await accentOnServer())?.value).toBe('orchid');

  // The server renders the choice, so the markup has it and needs no script to apply it.
  const rendered = await (await page.request.get(`${server()}/settings`)).text();
  expect(rendered).toMatch(/<html[^>]* data-accent="orchid"/);
  expect(rendered).not.toContain('jobfill:accent');

  // One the extension picked later wins. With every script file blocked nothing hydrates, so only the server's markup
  // can have set it, and it is there by the time <body> first exists.
  await push({ kind: 'accent', accent: 'indigo', updatedAt: Date.now() });
  // The open page follows without a reload.
  await expect(root).toHaveAttribute('data-accent', 'indigo');
  await expect(radio('Indigo')).toBeChecked();
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      document.documentElement.dataset.accentAtFirstBody = document.documentElement.dataset.accent;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.route('**/_next/**/*.js*', (route) => route.abort());
  await page.reload();
  await expect(root).toHaveAttribute('data-accent-at-first-body', 'indigo');
  await expect(radio('Indigo')).not.toBeChecked();
  await page.unroute('**/_next/**/*.js*');

  await page.reload();
  await expect(radio('Indigo')).toBeChecked();
  await expect(root).toHaveAttribute('data-accent', 'indigo');

  // This browser's copy follows the server's choice, and a stale or damaged one never beats it.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('jobfill:accent'))).toBe('indigo');
  await page.evaluate(() => localStorage.setItem('jobfill:accent', 'chartreuse'));
  await page.reload();
  await expect(radio('Indigo')).toBeChecked();
  await expect(root).toHaveAttribute('data-accent', 'indigo');

  // Back to the default, so the extension tests that sync against this server start from teal.
  await radio('Teal').check();
  await expect.poll(async () => (await accentOnServer())?.value).toBe('teal');
});
