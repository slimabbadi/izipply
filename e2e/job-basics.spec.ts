import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { deleteEmails, deleteProposals, insertEmails, insertProposals, type E2eProposalRow } from './db';
import { expect, test } from './test';
import type { Locator, Page, TestInfo } from '@playwright/test';

// Every update says which job it is about: Home's rows name the job, its role and where it stands now,
// and the job page's timeline carries the base facts (company, role, status, applied date).

const server = () => process.env.E2E_SERVER!;
const headers = () => ({ authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' });
const DAY = 86_400_000;
const tag = Date.now().toString(36);

async function push(mutation: unknown) {
  const response = await fetch(`${server()}/api/sync`, { method: 'POST', headers: headers(), body: JSON.stringify(mutation) });
  expect(response.ok).toBe(true);
}

const longCompany = 'Meridian Health Technologies and Diagnostics International Holding';
const mobileCompany = 'Northwind Maritime Logistics and Advanced Manufacturing International GmbH & Co. KG';
const mobileRole = 'Principal Staff Platform Reliability Engineering Lead, Payments Infrastructure and Compliance';
const foundCompany = 'Brightwater Clinical Research and Diagnostics Consortium International Holding AG';
const foundRole = 'Head of Regulatory Affairs and Clinical Operations, Europe and Asia Pacific';

function job(id: string, company: string, title: string, status: 'applied' | 'saved' | 'interviewing', appliedAt: number | undefined, now: number) {
  return {
    kind: 'upsert',
    job: {
      id, company, title, location: 'Berlin', url: '', urlKey: '', source: 'e2e', status, notes: '',
      ...(appliedAt === undefined ? {} : { appliedAt }),
      createdAt: now, updatedAt: appliedAt ?? now, history: [{ status, at: appliedAt ?? now }],
    },
  };
}

const proposals = async (rows: unknown[], remove = false) => (
  remove ? deleteProposals(rows as string[]) : insertProposals(rows as E2eProposalRow[])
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

const mail = async (rows: Mail[] | string[], remove = false) => (
  remove ? deleteEmails(rows as string[]) : insertEmails(rows as Mail[])
);

async function shot(target: Locator, testInfo: TestInfo, name: string) {
  const dir = process.env.JOB_BASICS_SCREENSHOTS;
  if (!dir) return;
  const path = join(dir, `${name}.png`);
  await mkdir(dir, { recursive: true });
  await target.screenshot({ path, animations: 'disabled' });
  void testInfo;
}

const basics = (scope: Page | Locator) => scope.locator('[data-job-basics]');

interface Fit {
  label: string;
  nameWidth: number;
  scrollWidth: number;
  clientWidth: number;
  applied: { x: number; y: number; width: number; height: number } | null;
  when: { x: number; y: number; width: number; height: number } | null;
}

/** Measures how the job's name sits in its entry without failing, so screenshots are taken before any assertion stops the test. */
async function measureFits(page: Page, scope: Locator, label: string, name = scope.locator('.job-basics-name').first()): Promise<Fit> {
  await name.waitFor({ state: 'attached' });
  await scope.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations({ subtree: true }).map((animation) => animation.finished));
  });
  const nameWidth = await name.evaluate((el) => el.getBoundingClientRect().width);
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  const applied = await scope.locator('.job-basics-applied').count()
    ? await scope.locator('.job-basics-applied').first().boundingBox()
    : null;
  const when = await scope.locator('.when').count()
    ? await scope.locator('.when').first().boundingBox()
    : null;
  return { label, nameWidth, scrollWidth, clientWidth, applied, when };
}

function expectFits(fit: Fit) {
  expect(fit.scrollWidth, `${fit.label}: page stays within its width`).toBeLessThanOrEqual(fit.clientWidth);
  expect(fit.nameWidth, `${fit.label}: job name keeps a visible width`).toBeGreaterThan(40);
  if (fit.applied && fit.when) {
    const a = fit.applied;
    const w = fit.when;
    const overlap = a.x < w.x + w.width && a.x + a.width > w.x && a.y < w.y + w.height && a.y + a.height > w.y;
    expect(overlap, `${fit.label}: applied text does not overlap .when`).toBe(false);
  }
}

test('every update entry says which job it is about, and invents no job for unlinked mail', async ({ page }, testInfo) => {
  const now = Date.now();
  const appliedAt = now - 32 * DAY;
  const earlier = now - 10 * DAY;
  const linked = `jb-linked-${tag}`;
  const saved = `jb-saved-${tag}`;
  const longId = `jb-long-${tag}`;
  const mobileId = `jb-mobile-${tag}`;
  const mobileSubject = `Next steps at Northwind ${tag}`;
  const foundSubject = `Interview invitation from Brightwater ${tag}`;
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
  const mobileMailRows: Mail[] = [
    {
      id: `jb-mobile-reply-${tag}`, jobId: mobileId, subject: mobileSubject, kind: 'interview',
      receivedAt: now - 3_600_000, excerpt: 'Could we book a technical interview?',
    },
    {
      id: `jb-mobile-found-${tag}`, subject: foundSubject, kind: 'interview',
      state: 'found', company: foundCompany, role: foundRole, receivedAt: now - 6 * DAY,
      excerpt: 'We would like to invite you to interview.',
    },
  ];

  try {
    await push(job(linked, 'Nordwind Robotics GmbH', 'Senior Backend Engineer', 'applied', appliedAt, now));
    await push(job(saved, 'Tidewater Analytics', 'Analyst', 'saved', undefined, now));
    await push(job(longId, longCompany, 'Staff Platform Engineer', 'applied', appliedAt, now));
    await push(job(mobileId, mobileCompany, mobileRole, 'interviewing', now - 400 * DAY, now));

    await mail([...mailRows, ...mobileMailRows]);
    await proposals(proposalRows);
    await page.goto(server());

    // Answers to confirm: a linked reply names the job, links to it and says where it stands now.
    // By the row's name, because a reply without a job lists every job in its picker.
    const row = (list: string, name: string) => page.locator(`#${list}-list > li`).filter({ has: page.locator('div:first-child').getByText(name, { exact: true }) });
    const reply = row('replies', 'Nordwind Robotics GmbH');
    await expect(reply.getByRole('link', { name: 'Nordwind Robotics GmbH' })).toHaveAttribute('href', `/jobs/${linked}`);
    await expect(reply).toContainText('Senior Backend Engineer');
    await expect(reply.getByText('Applied', { exact: true }).first()).toBeVisible();
    await expect(reply).toContainText('29 days');
    await expect(reply.getByRole('button', { name: 'Confirm interview, Nordwind Robotics GmbH' })).toBeEnabled();
    // A receipt for a job that was never sent suggests Applied, and says it is only saved so far.
    const savedReply = row('replies', 'Tidewater Analytics');
    await expect(savedReply.getByText('Saved', { exact: true })).toBeVisible();
    await expect(savedReply.getByRole('button', { name: 'Confirm application, Tidewater Analytics' })).toBeEnabled();

    // Unlinked mail shows only what the email said: no link, no status, and nothing to confirm yet.
    const unlinked = row('replies', 'Uplink Studio');
    await expect(unlinked).toContainText('Product Designer');
    await expect(unlinked.getByRole('link')).toHaveCount(0);
    await expect(unlinked.getByRole('button', { name: /^(Confirm|Add to job)/ })).toBeDisabled();
    // Without a company either, the subject stands in for it.
    await expect(row('replies', 'Quick question about the role').getByLabel('Which job is this about?')).toBeVisible();
    // Choosing a job names that job and its status; nothing is saved by choosing.
    await unlinked.getByLabel('Which job is this about?').selectOption(longId);
    const chosen = row('replies', longCompany);
    await expect(chosen.getByRole('link', { name: longCompany })).toHaveAttribute('href', `/jobs/${longId}`);
    await expect(chosen).toContainText('Staff Platform Engineer');
    await expect(chosen.getByRole('button', { name: /^(Confirm|Add to job)/ })).toBeEnabled();
    await shot(page.locator('#replies'), testInfo, 'answers-to-confirm');

    // Found in your email: no job yet, so a name and the status it would get, and nowhere to link.
    const found = row('found', 'Kestrel Labs');
    await expect(found).toContainText('Data Analyst');
    await expect(found).toContainText('Rejected');
    await expect(found.getByRole('link')).toHaveCount(0);
    await shot(page.locator('#found'), testInfo, 'found-applications');

    // Agent suggestions: an addition is not on the board yet, a deletion links to the job it would remove.
    const addition = row('suggestions', longCompany);
    await expect(addition).toContainText('Add this job');
    await expect(addition).toContainText('Platform Engineer');
    await expect(addition.getByRole('link')).toHaveCount(0);
    const deletion = row('suggestions', 'Nordwind Robotics GmbH');
    await expect(deletion).toContainText('Move to Trash');
    await expect(deletion.getByRole('link', { name: 'Nordwind Robotics GmbH' })).toHaveAttribute('href', `/jobs/${linked}`);
    await shot(page.locator('#suggestions'), testInfo, 'agent-suggestions');

    // Long names stay inside a phone's width in every list, with the role still readable.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const fits: Fit[] = [];
    const mobileReply = row('replies', mobileCompany);
    await expect(mobileReply).toContainText(mobileRole);
    fits.push(await measureFits(page, mobileReply, 'reply 390', mobileReply.getByRole('link', { name: mobileCompany })));
    await shot(mobileReply, testInfo, 'reply-390');
    const longFound = row('found', foundCompany);
    await expect(longFound).toContainText(foundRole);
    fits.push(await measureFits(page, longFound, 'found 390', longFound.getByText(foundCompany, { exact: true })));
    await shot(longFound, testInfo, 'found-390');
    const longAddition = row('suggestions', longCompany);
    fits.push(await measureFits(page, longAddition, 'suggestion 390', longAddition.getByText(longCompany, { exact: true }).first()));

    await page.goto(`${server()}/jobs/${mobileId}`);
    const mobileTimeline = page.getByRole('region', { name: 'What’s happened' });
    await expect(basics(mobileTimeline)).toContainText(`${mobileCompany}, ${mobileRole}`);
    await expect(basics(mobileTimeline).locator('.status')).toHaveText('Interviewing');
    await expect(basics(mobileTimeline)).toContainText(/Applied \d+ \w+ \d{4} · \d+ weeks ago/);
    fits.push(await measureFits(page, mobileTimeline, 'timeline 390'));
    await shot(mobileTimeline, testInfo, 'job-timeline-390');

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.reload();
    fits.push(await measureFits(page, mobileTimeline, 'timeline 1280'));
    await shot(mobileTimeline, testInfo, 'job-timeline-1280');
    for (const fit of fits) expectFits(fit);

    // Job timeline: base facts cover every entry in What's happened.
    await page.goto(`${server()}/jobs/${linked}`);
    const timeline = page.getByRole('region', { name: 'What’s happened' });
    await expect(basics(timeline)).toContainText('Nordwind Robotics GmbH, Senior Backend Engineer');
    await expect(basics(timeline).locator('.status')).toHaveText('Applied');
    await expect(basics(timeline)).toContainText(/Applied \d+ \w+(?: \d{4})? · 4 weeks ago/);
    await shot(timeline, testInfo, 'job-timeline');
  } finally {
    await mail([...mailRows, ...mobileMailRows].map((row) => row.id), true).catch((error) => console.error('Could not remove the test mail:', error));
    await proposals([token], true).catch((error) => console.error('Could not remove the test suggestions:', error));
    const updatedAt = Date.now() + 120_000;
    for (const id of [linked, saved, longId, mobileId]) {
      await push({ kind: 'delete', id, updatedAt }).catch((error) => console.error(`Could not delete ${id}:`, error));
    }
  }
});
