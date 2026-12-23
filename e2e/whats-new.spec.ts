import { deleteEmails, insertEmails } from './db';
import { expect, test } from './test';
import type { Locator, Page } from '@playwright/test';

// The "New" mark on Home's rows. Every test gets a fresh browser context, so its first visit is a first
// visit; what has been seen is kept in this browser only.

const server = () => process.env.E2E_SERVER!;

interface Mail {
  id: string;
  subject: string;
  kind: string;
  state?: 'pending' | 'found';
  company?: string;
  role?: string;
}

const made: string[] = [];
const mail = async (rows: Mail[], { live = false } = {}) => {
  made.push(...rows.map((r) => r.id));
  await insertEmails(rows, { notify: live });
};

test.afterEach(async () => {
  // Other tests share the database and would see these as replies.
  if (!made.length) return;
  await deleteEmails(made.splice(0));
});

const row = (page: Page, name: string) => page.locator('#replies-list > li, #found-list > li').filter({ hasText: name });
const mark = (page: Page, name: string) => row(page, name).getByText('New', { exact: true });
const said = (page: Page) => page.getByRole('status').filter({ hasText: 'New since your last visit' });
const animation = (el: Locator) => el.evaluate((node) => getComputedStyle(node).animationName);
const seen = (page: Page) => page.evaluate(() => localStorage.getItem('jobfill:whats-new:seen'));
const stored = (page: Page) => page.evaluate(() => `${localStorage.getItem('jobfill:whats-new:seen')} ${sessionStorage.getItem('jobfill:whats-new:shown')}`);

/** Opens Home and waits until its first look at what is new has been stored, so an absent mark means nothing is new. */
async function openHome(page: Page) {
  await page.goto(server());
  await expect.poll(() => seen(page)).not.toBeNull();
}

test('a backlog stays quiet on the first visit, and new mail is marked on its own row on the next', async ({ page, context }) => {
  await mail([{ id: 'wn-backlog', subject: 'Backlog reply', kind: 'interview', company: 'Backlogco', role: 'Designer' }]);
  await openHome(page);
  await expect(row(page, 'Backlogco')).toBeVisible();
  await expect(mark(page, 'Backlogco')).toHaveCount(0);

  await mail([
    { id: 'wn-reply', subject: 'Interview at Arrivalco', kind: 'interview', company: 'Arrivalco', role: 'Engineer' },
    { id: 'wn-found', subject: 'Your application', kind: 'rejected', state: 'found', company: 'Foundco', role: 'Analyst' },
  ]);
  await page.reload();
  await expect(mark(page, 'Arrivalco')).toBeVisible();
  await expect(mark(page, 'Foundco')).toBeVisible();
  await expect(mark(page, 'Backlogco')).toHaveCount(0);
  await expect(said(page)).toHaveText('New since your last visit: 1 answer to confirm and 1 application found in your email.');
  await expect(row(page, 'Arrivalco')).toHaveAttribute('data-enter', 'true');
  expect(await animation(row(page, 'Arrivalco'))).not.toBe('none');
  // Only one-way hashes are stored: no ids, names or subjects.
  expect(await stored(page)).not.toMatch(/wn-|Arrivalco|Foundco|Interview/);

  // A reload keeps the marks in this tab, without replaying the arrival.
  await page.reload();
  await expect(mark(page, 'Arrivalco')).toBeVisible();
  await expect(page.locator('li[data-enter]')).toHaveCount(0);

  // Opening Home in another tab marks nothing: it has all been seen.
  const other = await context.newPage();
  await openHome(other);
  await expect(row(other, 'Arrivalco')).toBeVisible();
  await expect(mark(other, 'Arrivalco')).toHaveCount(0);
});

test('mail that arrives while Home is open is marked, one arrival at a time', async ({ page }) => {
  const listening = page.waitForResponse((r) => r.url().endsWith('/api/events'));
  await openHome(page);
  await listening;

  await mail([{ id: 'wn-live-1', subject: 'Offer from Liveco', kind: 'offer', company: 'Liveco', role: 'Lead' }], { live: true });
  await expect(mark(page, 'Liveco')).toBeVisible();
  await expect(row(page, 'Liveco')).toHaveAttribute('data-enter', 'true');

  await mail([{ id: 'wn-live-2', subject: 'Next steps', kind: 'interview', company: 'Laterco', role: 'Engineer' }], { live: true });
  await expect(row(page, 'Laterco')).toHaveAttribute('data-enter', 'true');
  // The first arrival stays marked, but only the new row draws the eye.
  await expect(mark(page, 'Liveco')).toBeVisible();
  await expect(row(page, 'Liveco')).not.toHaveAttribute('data-enter');
});

test('mail is not marked seen while the tab is hidden, and is marked when it is shown', async ({ page }) => {
  // Lets the test hide and show the tab, which headless Chromium can't do by itself.
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => (sessionStorage.getItem('e2e-hidden') ? 'hidden' : 'visible'),
    });
  });
  await openHome(page);
  const before = await seen(page);

  await page.evaluate(() => sessionStorage.setItem('e2e-hidden', '1'));
  await mail([{ id: 'wn-hidden', subject: 'Hello', kind: 'received', company: 'Hiddenco', role: 'Engineer' }]);
  await page.reload();
  await expect(row(page, 'Hiddenco')).toBeVisible();
  await expect(page.locator('[data-hydrated="true"]')).toHaveCount(1);
  await expect(mark(page, 'Hiddenco')).toHaveCount(0);
  expect(await seen(page)).toBe(before);

  await page.evaluate(() => {
    sessionStorage.removeItem('e2e-hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(mark(page, 'Hiddenco')).toBeVisible();
  await expect(row(page, 'Hiddenco')).toHaveAttribute('data-enter', 'true');
  expect(await seen(page)).not.toBe(before);
});

test('with reduced motion a new row is marked without animating', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHome(page);
  await mail([{ id: 'wn-calm', subject: 'Thanks for applying', kind: 'received', company: 'Calmco', role: 'Writer' }]);
  await page.reload();
  await expect(mark(page, 'Calmco')).toBeVisible();
  expect(await animation(row(page, 'Calmco'))).toBe('none');
});
