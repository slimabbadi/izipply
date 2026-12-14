import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';

// The base facts of a job (company, role, status, applied date, last reply) travel with every
// update entry: what's new, reply cards, found applications, agent suggestions and the job timeline.

const run = promisify(execFile);
const root = new URL('..', import.meta.url).pathname;
const server = () => process.env.E2E_SERVER!;
const headers = () => ({ authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' });
const DAY = 86_400_000;
const tag = Date.now().toString(36);

async function push(mutation: unknown) {
  const response = await fetch(`${server()}/api/sync`, { method: 'POST', headers: headers(), body: JSON.stringify(mutation) });
  expect(response.ok).toBe(true);
}

const longCompany = 'Meridian Health Technologies and Diagnostics International Holding';

function job(id: string, company: string, title: string, status: 'applied' | 'saved', appliedAt: number | undefined, now: number) {
  return {
    kind: 'upsert',
    job: {
      id, company, title, location: 'Berlin', url: '', urlKey: '', source: 'e2e', status, notes: '',
      ...(appliedAt === undefined ? {} : { appliedAt }),
      createdAt: now, updatedAt: appliedAt ?? now, history: [{ status, at: appliedAt ?? now }],
    },
  };
}

const proposals = async (rows: unknown[], remove = false) => run(
  'pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-proposals.ts', ...(remove ? ['--delete'] : []), JSON.stringify(rows)],
  { cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL } },
);

interface Mail {
  id: string;
  jobId?: string;
  subject: string;
  kind: string;
  state?: 'pending' | 'found' | 'accepted';
  company?: string;
  role?: string;
  receivedAt?: number;
  excerpt?: string;
}

const mail = async (rows: Mail[] | string[], remove = false) => run(
  'pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-emails.ts', ...(remove ? ['--delete'] : []), JSON.stringify(rows)],
  { cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL } },
);

async function shot(target: Locator, testInfo: TestInfo, name: string) {
  const dir = process.env.JOB_BASICS_SCREENSHOTS;
  const path = dir ? join(dir, `${name}.png`) : testInfo.outputPath(`${name}.png`);
  if (dir) await mkdir(dir, { recursive: true });
  await target.screenshot({ path, animations: 'disabled' });
}

const basics = (scope: Page | Locator) => scope.locator('[data-job-basics]');

test('every update entry shows the applied job’s base facts, and invents none for unlinked mail', async ({ page }, testInfo) => {
  const now = Date.now();
  const appliedAt = now - 32 * DAY;
  const earlier = now - 10 * DAY;
  const linked = `jb-linked-${tag}`;
  const saved = `jb-saved-${tag}`;
  const longId = `jb-long-${tag}`;
  const token = `E2E basics ${tag}`;
  const proposalRows = [
    {
      kind: 'add', tokenName: token, reason: 'Found on their careers page',
      company: longCompany, title: 'Platform Engineer', status: 'applied', appliedAt: earlier,
    },
    { kind: 'delete', tokenName: token, reason: 'Posting is gone', jobId: linked },
  ];
  const mailRows: Mail[] = [
    {
      id: `jb-old-${tag}`, jobId: linked, subject: 'Thanks for applying', kind: 'received',
      state: 'accepted', receivedAt: now - 20 * DAY, excerpt: 'We received your application.',
    },
    {
      id: `jb-reply-${tag}`, jobId: linked, subject: 'Interview invitation at Nordwind', kind: 'interview',
      receivedAt: now - 3 * DAY, excerpt: 'Would you like to talk next week?',
    },
    {
      id: `jb-unlinked-${tag}`, subject: 'Application received at Uplink', kind: 'received',
      company: 'Uplink Studio', role: 'Product Designer', receivedAt: now - 2 * DAY,
      excerpt: 'Thank you for applying to Uplink Studio.',
    },
    {
      id: `jb-saved-${tag}`, jobId: saved, subject: 'We saw your draft', kind: 'received',
      receivedAt: now - 1 * DAY, excerpt: 'A quick note before you send it.',
    },
    {
      id: `jb-unnamed-${tag}`, subject: 'Quick question about the role', kind: 'unsorted',
      receivedAt: now - 4 * DAY, excerpt: 'Could you share your notice period?',
    },
    {
      id: `jb-found-${tag}`, subject: 'Kestrel Labs | Your application', kind: 'rejected',
      state: 'found', company: 'Kestrel Labs', role: 'Data Analyst', receivedAt: now - 5 * DAY,
      excerpt: 'Unfortunately we are not moving forward.',
    },
  ];

  try {
    await push(job(linked, 'Nordwind Robotics GmbH', 'Senior Backend Engineer', 'applied', appliedAt, now));
    await push(job(saved, 'Tidewater Analytics', 'Analyst', 'saved', undefined, now));
    await push(job(longId, longCompany, 'Staff Platform Engineer', 'applied', appliedAt, now));

    // First visible visit: the backlog is quiet, so the mail added next is what's new.
    await page.goto(server());
    await expect(page.locator('[data-whats-new], [data-whats-new-empty]')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('jobfill:whats-new:seen'))).not.toBeNull();

    await mail(mailRows);
    await proposals(proposalRows);
    await page.reload();

    // New since your last visit: linked jobs carry status and applied date; unlinked mail only its name.
    const news = page.locator('[data-whats-new]');
    await expect(news).toBeVisible();
    const linkedRow = news.getByRole('listitem').filter({ hasText: 'Nordwind Robotics GmbH, Senior Backend Engineer' });
    await expect(linkedRow).toContainText('Applied');
    await expect(linkedRow).toContainText(/Applied \d+ \w+ · 4 weeks ago/);
    await expect(linkedRow).toContainText('Interview invitation');
    const savedRow = news.getByRole('listitem').filter({ hasText: 'Tidewater Analytics, Analyst' });
    await expect(savedRow).toContainText('Saved');
    await expect(savedRow).not.toContainText('Applied');
    const unlinkedRow = news.getByRole('listitem').filter({ hasText: 'Uplink Studio, Product Designer' });
    await expect(unlinkedRow).not.toContainText(/Applied \d/);
    await expect(unlinkedRow.locator('.status')).toHaveCount(0);
    await expect(news.getByRole('listitem').filter({ hasText: 'Kestrel Labs, Data Analyst' })).toContainText('Rejected');
    await shot(news, testInfo, 'whats-new');

    // Replies to check: the job's facts sit above each message.
    const replyFor = (subject: string) => page.locator('article.reply').filter({ has: page.getByText(subject) });
    const reply = replyFor('Interview invitation at Nordwind');
    await expect(basics(reply)).toContainText('Nordwind Robotics GmbH, Senior Backend Engineer');
    await expect(basics(reply).locator('.status')).toHaveText('Applied');
    await expect(basics(reply)).toContainText(/Applied \d+ \w+ · 4 weeks ago/);
    await expect(basics(reply)).toContainText(/Last reply \d+ days ago/);
    const savedCard = replyFor('We saw your draft');
    await expect(basics(savedCard)).toContainText('Tidewater Analytics, Analyst');
    await expect(basics(savedCard).locator('.status')).toHaveText('Saved');
    await expect(basics(savedCard)).not.toContainText(/Applied \d/);
    const unlinkedCard = replyFor('Application received at Uplink');
    await expect(basics(unlinkedCard)).toHaveText('Uplink Studio, Product Designer');
    await expect(unlinkedCard).not.toContainText(/Applied \d/);
    await expect(basics(replyFor('Quick question about the role'))).toHaveCount(0);
    // The job select and the base line name the same job, even after choosing another one.
    await unlinkedCard.getByLabel('Job').selectOption(longId);
    await expect(basics(unlinkedCard)).toContainText(`${longCompany}, Staff Platform Engineer`);
    await expect(basics(unlinkedCard).locator('.status')).toHaveText('Applied');
    await unlinkedCard.getByLabel('Job').selectOption('');
    await shot(page.locator('#replies'), testInfo, 'replies-to-check');

    // Found in your email: no linked job, so the stage and name only, never an applied date.
    const found = page.locator('form.reply').filter({ has: page.getByText('Kestrel Labs | Your application') });
    await expect(basics(found)).toContainText('Kestrel Labs, Data Analyst');
    await expect(basics(found).locator('.status')).toHaveText('Rejected');
    await expect(found).not.toContainText(/Applied \d/);
    await shot(page.locator('#found'), testInfo, 'found-applications');

    // Agent suggestions: the addition's own status and date, and the live job's for a deletion.
    const addition = page.locator('#suggestions article.reply').filter({ hasText: longCompany });
    await expect(basics(addition)).toContainText(longCompany);
    await expect(basics(addition).locator('.status')).toHaveText('Applied');
    await expect(basics(addition)).toContainText(/Applied \d+ \w+ · 10 days ago/);
    // An addition is not on the board yet, so its name has nowhere to link.
    await expect(basics(addition).getByRole('link')).toHaveCount(0);
    const deletion = page.locator('#suggestions article.reply').filter({ hasText: 'Nordwind Robotics GmbH' });
    await expect(basics(deletion).locator('.status')).toHaveText('Applied');
    await expect(basics(deletion)).toContainText(/Applied \d+ \w+ · 4 weeks ago/);
    await expect(basics(deletion).getByRole('link', { name: 'Nordwind Robotics GmbH, Senior Backend Engineer' }))
      .toHaveAttribute('href', new RegExp(`/jobs/${linked}$`));
    await shot(page.locator('#suggestions'), testInfo, 'agent-suggestions');

    // The long name truncates on a phone instead of widening the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const longBasics = basics(page.locator('article.reply').filter({ has: page.getByText('Interview invitation at Nordwind') })).first();
    await expect(longBasics).toBeVisible();
    expect(await longBasics.locator('.job-basics-name').evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 860 });

    // Job timeline: base facts cover every entry in What's happened.
    await page.goto(`${server()}/jobs/${linked}`);
    const timeline = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'What’s happened' }) });
    await expect(basics(timeline)).toContainText('Nordwind Robotics GmbH, Senior Backend Engineer');
    await expect(basics(timeline).locator('.status')).toHaveText('Applied');
    await expect(basics(timeline)).toContainText(/Applied \d+ \w+ · 4 weeks ago/);
    await shot(timeline, testInfo, 'job-timeline');
  } finally {
    await mail(mailRows.map((row) => row.id), true).catch((error) => console.error('Could not remove the test mail:', error));
    await proposals([token], true).catch((error) => console.error('Could not remove the test suggestions:', error));
    const updatedAt = Date.now() + 120_000;
    for (const id of [linked, saved, longId]) {
      await push({ kind: 'delete', id, updatedAt }).catch((error) => console.error(`Could not delete ${id}:`, error));
    }
  }
});
