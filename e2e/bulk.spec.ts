import {
  clearGmailAccount, deleteEmails, hideLiveJobs, insertEmails, resetHomeWidgets, restoreHiddenJobs,
  setGmailAccount, setHomeWidgets, type E2eGmailState, type E2eMailRow,
} from './db';
import { expect, test } from './test';
import { pullAllChanges } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import { seedJob, seedMutation } from './seed';
import { forget, push, seedJob as seedSyncJob, server } from './sync';

async function tool(script: string, args: string[]): Promise<{ stdout: string }> {
  if (script === 'e2e-home') {
    if (args[0] === '--reset') await resetHomeWidgets();
    else await setHomeWidgets(args);
    return { stdout: '' };
  }
  if (script === 'e2e-emails') {
    if (args[0] === '--delete') await deleteEmails(JSON.parse(args[1]!) as string[]);
    else await insertEmails(JSON.parse(args[0]!) as E2eMailRow[], { notify: args[1] === '--notify' });
    return { stdout: '' };
  }
  if (script === 'e2e-gmail') {
    if (args[0] === '--clear') await clearGmailAccount();
    else await setGmailAccount(JSON.parse(args[0]!) as E2eGmailState);
    return { stdout: '' };
  }
  if (script === 'e2e-jobs') {
    if (args[0] === '--hide') return { stdout: JSON.stringify(await hideLiveJobs()) };
    await restoreHiddenJobs(JSON.parse(args[1]!) as string[]);
    return { stdout: '' };
  }
  throw new Error(`Unknown e2e tool: ${script}`);
}

const appDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.TIME_ZONE || 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Noon UTC on the calendar day `days` before today in the app's time zone, so DST never shifts a wait by a day. */
function daysAgoMoment(days: number, now: number): number {
  const [y = 0, m = 1, d = 1] = appDay.format(new Date(now)).split('-').map(Number);
  return Date.UTC(y, m - 1, d - days, 12);
}

/** Puts jobs on the server, as a device would, applied unless told otherwise. `daysAgo` backdates the application. Returns their ids. */
async function seedJobs(prefix: string, companies: string[], status = 'applied', daysAgo: number[] = []) {
  const now = Date.now();
  const ids = companies.map((_, i) => `${prefix}-${i}`);
  await Promise.all(companies.map((company, i) => {
    const job = {
      id: ids[i], company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status, notes: '',
      appliedAt: daysAgoMoment(daysAgo[i] ?? 0, now), createdAt: now, updatedAt: now, history: [{ status, at: now }],
    };
    return push({ kind: 'upsert', job });
  }));
  return ids;
}

/** The statuses the server holds, so a test checks what was saved, not just what is drawn. */
async function statuses(ids: string[]) {
  const changes = await pullAllChanges(server(), process.env.E2E_TOKEN!);
  return Object.fromEntries(ids.map((id) => [id, changes.find((c) => c.job?.id === id)?.job?.status]));
}

const stageCount = (page: Page, name: string) => page.getByRole('region', { name, exact: true }).locator('.column-head .count');

/** How many line boxes a text node occupies: more than one means it wrapped. */
async function textLines(target: Locator) {
  return target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => Math.round(rect.top / 4))).size;
  });
}

test('Today offers next steps after the last open job closes', async ({ page }) => {
  const seed = seedMutation();
  await tool('e2e-home', ['gmail']);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server()}/jobs/${seedJob.id}`);
    const connect = page.getByRole('link', { name: 'Connect Gmail' });
    await expect(connect).toHaveAttribute('href', '/api/gmail/connect');
    await page.getByRole('button', { name: 'Rejected' }).click();
    await expect.poll(() => statuses([seedJob.id])).toEqual({ [seedJob.id]: 'rejected' });

    await page.goto(server());
    await expect(connect).toHaveAttribute('href', '/api/gmail/connect');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: 'Add job' }).first()).toHaveAttribute('href', '/jobs/new');
    await main.getByRole('link', { name: 'Open the board' }).first().click();
    await expect(page).toHaveURL(`${server()}/board`);
  } finally {
    await push({ ...seed, job: { ...seed.job, updatedAt: Date.now() } });
    await tool('e2e-home', ['--reset']);
  }
});

test('long job lists show a preview and bulk selection follows the shown cards', async ({ page }) => {
  const ids = await seedJobs('preview-board', Array.from({ length: 10 }, (_, i) => `Previewco ${i + 1}`));
  try {
    await page.goto(`${server()}/board?q=Previewco&sort=company`);
    const applied = page.getByRole('region', { name: 'Applied' });
    const expand = applied.getByRole('button', { name: 'Show 2 more' });
    await expect(stageCount(page, 'Applied')).toHaveText('10');
    await expect(applied.getByRole('link', { name: /Previewco/ })).toHaveCount(8);
    await expect(expand).toHaveAttribute('aria-expanded', 'false');

    // Selecting the whole column shows the whole column, so nothing picked is hidden.
    const selectAll = applied.getByLabel('Select all in Applied');
    await selectAll.check();
    await expect(page.getByText('10 selected')).toBeVisible();
    await expect(applied.getByRole('link', { name: /Previewco/ })).toHaveCount(10);
    await expect(expand).toHaveCount(0);

    // Folding the preview back lets go of the cards it hides, and the column reads as partly picked.
    await applied.getByRole('button', { name: 'Show fewer' }).click();
    await expect(page.getByText('8 selected')).toBeVisible();
    await expect(applied.getByRole('link', { name: /Previewco 10/ })).toHaveCount(0);
    await expect(selectAll).not.toBeChecked();
    await selectAll.click();
    await expect(page.getByText('10 selected')).toBeVisible();
    await applied.getByRole('button', { name: 'Show fewer' }).click();
    await page.getByLabel('Search jobs').fill('Previewco 10');
    await expect(applied.getByRole('link', { name: /Previewco 10/ })).toBeVisible();
    await expect(expand).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server()}/?jobs-q=Previewco`);
    const waiting = page.getByRole('region', { name: /Waiting to hear/ });
    await expect(waiting.getByRole('link', { name: /Previewco/ })).toHaveCount(8);
    await waiting.getByRole('button', { name: 'Show 2 more' }).click();
    await expect(waiting.getByRole('link', { name: /Previewco/ })).toHaveCount(10);
  } finally {
    await forget(ids);
  }
});

/** What each line of Today's waiting list draws: the days it says, and how much of its track the bar fills. */
async function waitLines(page: Page) {
  return page.locator('#today-waiting-jobs > li').evaluateAll((items) => items.map((item) => {
    const track = item.querySelector('.track')!.getBoundingClientRect();
    const bar = item.querySelector('.track > span')!.getBoundingClientRect();
    const label = item.querySelector('.days')!.textContent!;
    return {
      name: item.querySelector('strong')!.textContent!,
      days: label === 'Today' ? 0 : Number.parseInt(label, 10),
      fill: bar.width / track.width,
    };
  }));
}

test('the waiting tracks scale to the longest wait on screen, and the tick only shows where it means something', async ({ page }) => {
  const ages = [0, 1, 2, 3, 4, 5, 6, 7, 40, 90];
  const ids = await seedJobs('wait-track', ages.map((age) => `Waitco ${age}d`), 'applied', ages);
  const waiting = page.getByRole('region', { name: /Waiting to hear/ });
  const tick = page.locator('#today-waiting-jobs[data-tick]');
  const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 1);
  try {
    // Newest first, the eight-line preview hides the 40 and 90 day waits, so the 7-day wait fills its track.
    await page.goto(`${server()}/?jobs-q=Waitco&jobs-sort=applied`);
    await expect(waiting.getByRole('link', { name: /Waitco/ })).toHaveCount(8);
    let lines = await waitLines(page);
    expect(Math.max(...lines.map((l) => l.days))).toBe(7);
    for (const line of lines) near(line.fill, line.days / 7);
    // Nobody has waited past the follow-up threshold on screen, so there is nothing to mark.
    await expect(tick).toHaveCount(0);
    expect(lines.find((l) => l.days === 0)!.fill).toBe(0);

    // Showing the rest rescales every line to the 90-day wait, and day 14 now falls inside the track.
    await waiting.getByRole('button', { name: 'Show 2 more' }).click();
    await expect(waiting.getByRole('link', { name: /Waitco/ })).toHaveCount(10);
    await expect.poll(async () => (await waitLines(page)).find((l) => l.days === 7)!.fill).toBeCloseTo(7 / 90, 1);
    lines = await waitLines(page);
    for (const line of lines) near(line.fill, line.days / 90);
    near(lines.find((l) => l.days === 90)!.fill, 1);
    await expect(tick).toHaveCount(1);
    const due = await tick.evaluate((list) => {
      const track = list.querySelector('.track')!.getBoundingClientRect();
      return (Number.parseFloat(getComputedStyle(list).getPropertyValue('--due')) / 100) * track.width;
    });
    expect(due).toBeGreaterThan(0);
    await expect(waiting.getByText('marked by the tick')).toBeVisible();

    // A search that leaves only short waits rescales again, and the tick goes with the long ones.
    await page.getByLabel('Search today’s jobs').fill('Waitco 2d');
    await expect(waiting.getByRole('link', { name: /Waitco 2d/ })).toHaveCount(1);
    await expect(waiting.getByRole('link', { name: /Waitco/ })).toHaveCount(1);
    await expect.poll(async () => (await waitLines(page))[0]!.fill).toBeCloseTo(1, 1);
    lines = await waitLines(page);
    expect(lines).toHaveLength(1);
    near(lines[0]!.fill, 1);
    await expect(tick).toHaveCount(0);

    // A wait of zero days has nothing to draw, and a list of only those has nothing to divide by.
    await page.getByLabel('Search today’s jobs').fill('Waitco 0d');
    await expect(waiting.getByRole('link', { name: /Waitco 0d/ })).toHaveCount(1);
    await expect(waiting.getByRole('link', { name: /Waitco/ })).toHaveCount(1);
    lines = await waitLines(page);
    expect(lines).toEqual([{ name: 'Waitco 0d', days: 0, fill: 0 }]);
    await expect(tick).toHaveCount(0);
  } finally {
    await forget(ids);
  }
});

test('waiting preview rescales smoothly when 47 older jobs are shown and hidden', async ({ page }, testInfo) => {
  const ages = [...Array(4).fill(2), ...Array(4).fill(3), ...Array(47).fill(30)];
  const ids = await seedJobs('wait-preview', ages.map((_, i) => `Preview wait ${String(i).padStart(2, '0')}`), 'applied', ages);
  const waiting = page.getByRole('region', { name: /Waiting to hear/ });
  const firstBar = waiting.locator('.track > span').first();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${server()}/?jobs-q=Preview%20wait&jobs-sort=applied`);
    await expect(waiting.getByRole('button', { name: 'Show 47 more' })).toBeVisible();
    let lines = await waitLines(page);
    expect(lines.map((line) => line.days)).toEqual(ages.slice(0, 8));
    for (const line of lines) expect(line.fill).toBeCloseTo(line.days / 3, 2);
    await waiting.screenshot({ path: testInfo.outputPath('waiting-preview.png') });

    await waiting.getByRole('button', { name: 'Show 47 more' }).click();
    await expect(waiting.locator('li')).toHaveCount(55);
    const expandedAnimation = await firstBar.evaluate((bar) => {
      const animation = bar.getAnimations()[0];
      if (!animation) return null;
      animation.pause();
      animation.currentTime = 120;
      return bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width;
    });
    expect(expandedAnimation).not.toBeNull();
    expect(expandedAnimation!).toBeGreaterThan(2 / 30);
    expect(expandedAnimation!).toBeLessThan(2 / 3);
    await firstBar.evaluate((bar) => bar.getAnimations().forEach((animation) => animation.finish()));
    await expect.poll(async () => (await waitLines(page))[0]!.fill).toBeCloseTo(2 / 30, 2);
    await expect.poll(async () => (await waitLines(page)).every((line) => Math.abs(line.fill - line.days / 30) < 0.01)).toBe(true);
    lines = await waitLines(page);
    expect(lines.at(-1)!.fill).toBeCloseTo(1, 2);
    await waiting.screenshot({ path: testInfo.outputPath('waiting-expanded.png') });

    await waiting.getByRole('button', { name: 'Show fewer' }).click();
    await expect(waiting.locator('li')).toHaveCount(8);
    const collapsedAnimation = await firstBar.evaluate((bar) => {
      const animation = bar.getAnimations()[0];
      if (!animation) return null;
      animation.pause();
      animation.currentTime = 120;
      return bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width;
    });
    expect(collapsedAnimation).not.toBeNull();
    expect(collapsedAnimation!).toBeGreaterThan(2 / 30);
    expect(collapsedAnimation!).toBeLessThan(2 / 3);
    await firstBar.evaluate((bar) => bar.getAnimations().forEach((animation) => animation.finish()));
    await expect.poll(async () => (await waitLines(page))[0]!.fill).toBeCloseTo(2 / 3, 2);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waiting.getByRole('button', { name: 'Show 47 more' }).click();
    await expect(waiting.locator('li')).toHaveCount(55);
    expect(await firstBar.evaluate((bar) => bar.getAnimations().length)).toBe(0);
    expect((await waitLines(page))[0]!.fill).toBeCloseTo(2 / 30, 2);
  } finally {
    await forget(ids);
  }
});

test('a quiet application says so on the board and on its job page, and a short history has no controls', async ({ page }) => {
  const ids = await seedJobs('quiet-job', ['Quietco Old', 'Quietco New'], 'applied', [20, 3]);
  try {
    await page.goto(`${server()}/board?q=Quietco`);
    const old = page.locator('.card', { hasText: 'Quietco Old' });
    const fresh = page.locator('.card', { hasText: 'Quietco New' });
    await expect(old.locator('.when')).toHaveText(/^\d+ days waiting$/);
    await expect(fresh.locator('.when')).not.toHaveText(/waiting/);
    // Amber alone isn't a signal, so the words carry it too, and only for a card that is still applied.
    await expect(old.locator('.when')).toHaveAttribute('data-quiet', 'true');
    await expect(fresh.locator('.when[data-quiet]')).toHaveCount(0);
    await old.getByLabel('Status of Quietco Old').selectOption('interviewing');
    await expect(old.locator('.when[data-quiet]')).toHaveCount(0);

    // Once the job is past applied there is no wait to report; setting it back brings the line back.
    await expect.poll(() => statuses([ids[0]!])).toEqual({ [ids[0]!]: 'interviewing' });
    await page.goto(`${server()}/jobs/${ids[0]}`);
    await expect(page.getByRole('button', { name: 'Interviewing', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.job-wait')).toHaveCount(0);
    await page.getByRole('button', { name: 'Applied', exact: true }).click();
    await expect.poll(() => statuses([ids[0]!])).toEqual({ [ids[0]!]: 'applied' });
    await page.reload();
    await expect(page.locator('.job-wait')).toHaveText(/^Applied \d+ \w+ \d{4}, \d+ days ago\. Worth a follow-up\.$/);
    await page.goto(`${server()}/jobs/${ids[1]}`);
    await expect(page.locator('.job-wait')).toHaveText(/days ago\.$/);
    await expect(page.locator('.job-wait')).not.toContainText('follow-up');

    // One status event is nothing to search, filter or sort.
    await expect(page.getByRole('heading', { name: 'What’s happened' })).toBeVisible();
    await expect(page.getByLabel('Search job history')).toHaveCount(0);
  } finally {
    await forget(ids);
  }
});

test('closes an application as no response from Today, the board and its job page, with Undo', async ({ page }) => {
  const ids = await seedJobs('no-response', ['Silent GmbH & Co. KG', 'Otherco'], 'applied', [20, 2]);
  const [silent] = ids;
  try {
    await page.goto(`${server()}/?jobs-q=Silent`);
    const waiting = page.getByRole('region', { name: /Waiting to hear/ });
    await expect(waiting.getByText(/mark it No response/)).toBeVisible();
    await waiting.getByRole('button', { name: 'No response' }).click();
    await expect(page.getByText('Silent GmbH & Co. KG marked as no response.')).toBeVisible();
    await expect(waiting.getByRole('link', { name: /Silent/ })).toHaveCount(0);
    // The extension-facing status stays applied.
    await expect.poll(() => statuses([silent!])).toEqual({ [silent!]: 'applied' });
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Silent GmbH & Co. KG is waiting to hear again.')).toBeVisible();
    await expect(waiting.getByRole('link', { name: /Silent/ })).toBeVisible();

    // Today's bulk selection closes it too.
    await page.goto(`${server()}/?jobs-q=Silent`);
    await page.getByLabel('Select Silent GmbH & Co. KG').check();
    await page.getByRole('region', { name: 'Selected jobs' }).getByRole('button', { name: 'No response' }).click();
    await expect(page.getByText('1 job marked as no response.')).toBeVisible();

    // On the board it leaves Applied and folds below under No response, still found by a filter.
    await page.goto(`${server()}/board?q=Silent`);
    await expect(stageCount(page, 'Applied')).toHaveText('0');
    // The seeded job and Otherco still wait; Silent no longer counts as waiting to hear.
    await expect(page.getByText('2 waiting to hear')).toBeVisible();
    // The filter opens the No response fold so a matching job is never hidden.
    const fold = page.locator('details.closed summary', { hasText: 'No response' });
    await expect(fold).toContainText('1');
    const card = page.locator('#board-no-response .card', { hasText: 'Silent' });
    await expect(card).toBeVisible();
    await expect(card.locator('.status-select select')).toHaveValue('no-response');
    await expect(card.locator('.status-select')).toContainText('No response');

    // The job page shows the chip and when it was closed, and Reopen returns it to waiting.
    await page.goto(`${server()}/jobs/${silent}`);
    await expect(page.getByText(/^Closed as no response on /)).toBeVisible();
    await expect(page.locator('.timeline')).toContainText('No response');
    await page.getByRole('button', { name: 'Reopen' }).click();
    await expect(page.getByText('Silent GmbH & Co. KG is waiting to hear again.')).toBeVisible();
    await page.reload();
    await expect(page.getByText(/^Closed as no response on /)).toHaveCount(0);
    await page.goto(`${server()}/?jobs-q=Silent`);
    await expect(page.getByRole('region', { name: /Waiting to hear/ }).getByRole('link', { name: /Silent/ })).toBeVisible();
  } finally {
    await forget(ids);
  }
});

test('Today’s stat strip links to its sections through valid list markup', async ({ page }) => {
  const ids = await seedJobs('stat-links', ['Statco One'], 'applied', [2]);
  try {
    await page.goto(server());
    const waiting = page.getByRole('link', { name: 'Waiting to hear', exact: true });
    const strip = waiting.locator('xpath=ancestor::dl');
    // Only div groups of dt and dd may sit directly in a dl, so the link lives inside the term.
    await expect(strip.locator(':scope > :not(div)')).toHaveCount(0);
    await expect(strip.locator('.stat dt a')).not.toHaveCount(0);
    await expect(waiting).toHaveAttribute('href', '#waiting');
    // The whole cell is the target, not just the words. The strip sits below the needs-you widgets.
    await waiting.scrollIntoViewIfNeeded();
    const cell = await waiting.locator('xpath=ancestor::div[contains(@class,"stat")]').boundingBox();
    await page.mouse.click(cell!.x + cell!.width - 8, cell!.y + 8);
    await expect(page).toHaveURL(/#waiting$/);
    // The jump lands the section's heading below the sticky bar, not under it.
    await expect.poll(() => page.evaluate(() => {
      const heading = document.querySelector('#waiting')!.getBoundingClientRect().top;
      return heading >= document.querySelector('.topbar')!.getBoundingClientRect().bottom;
    })).toBe(true);
  } finally {
    await forget(ids);
  }
});

test('Today’s status chips and a long job’s breadcrumb keep their text on one line at 320px', async ({ page }) => {
  const ids = await seedJobs('nowrap', ['Sächsische Maschinenbau- und Automatisierungstechnik Aktiengesellschaft'], 'interviewing');
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(server());
    const chip = page.locator('.today-jobs .status').first();
    await expect(chip).toBeVisible();
    expect(await textLines(chip)).toBe(1);

    await page.goto(`${server()}/jobs/${ids[0]}`);
    const crumb = page.locator('.crumbs a').first();
    await expect(crumb).toHaveText('Jobs');
    await expect(crumb).toBeVisible();
    expect(await textLines(crumb)).toBe(1);
  } finally {
    await forget(ids);
  }
});

test('a long unbroken job word stays inside its board card at 1280 and 390', async ({ page }) => {
  const word = 'W'.repeat(40);
  const id = `long-card-${crypto.randomUUID()}`;
  await seedSyncJob(id, word, {
    title: 'E'.repeat(40), location: 'F'.repeat(40), urlKey: `jobs.example.com/${id}`,
  });
  try {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${server()}/board?q=${encodeURIComponent(word)}`);
      const card = page.locator('.card', { hasText: word });
      await expect(card).toBeVisible();
      const outside = await card.evaluate((el) => {
        const inner = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).borderRightWidth);
        const bad: { text: string; right: number }[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          if (!node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width > 0 && rect.height > 0 && rect.right > inner + 0.5) {
              bad.push({ text: node.textContent.trim().slice(0, 20), right: rect.right });
            }
          }
        }
        return bad;
      });
      expect(outside, `text past the card inner right edge at ${width}px`).toEqual([]);
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth, width: window.innerWidth,
      }));
      expect(overflow.scroll, `page horizontal scroll at ${width}px`).toBeLessThanOrEqual(overflow.width);
    }
  } finally {
    await forget([id]);
  }
});

test('the phone tab bar keeps each label on one line inside its tab on a 300px phone', async ({ page }) => {
  await page.setViewportSize({ width: 300, height: 640 });
  await page.goto(server());
  const tabs = await page.locator('.sidebar nav a').evaluateAll((links) => links.map((link) => {
    const tab = link.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(link.querySelector('span:not(.badge)')!);
    const text = range.getBoundingClientRect();
    return { name: link.textContent!.trim(), lines: range.getClientRects().length, inside: text.bottom <= tab.bottom && text.left >= tab.left && text.right <= tab.right };
  }));
  expect(tabs.length).toBeGreaterThan(3);
  for (const tab of tabs) expect(tab, tab.name).toMatchObject({ lines: 1, inside: true });
});

test('on a phone the board leaves Add job to the tab bar, and the selection bar’s actions share its width', async ({ page }) => {
  const ids = await seedJobs('phone-board', ['Phoneco Alpha']);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server()}/board?jobs-q=Phoneco`);
    await expect(page.locator('.sidebar nav').getByRole('link', { name: 'Add job' })).toBeVisible();
    await expect(page.locator('main').getByRole('link', { name: 'Add job' })).toBeHidden();

    await page.getByLabel('Select Phoneco Alpha').check();
    const actions = page.locator('.bulk-actions');
    await expect(actions.getByRole('button', { name: 'Mark rejected' })).toBeVisible();
    // Each action grows to fill its row, so the last one in a row ends at the bar's edge.
    const gap = await actions.evaluate((bar) => {
      const right = bar.getBoundingClientRect().right;
      const boxes = [...bar.children].map((child) => child.getBoundingClientRect());
      // Controls of different heights share a row when their boxes overlap vertically.
      const rowEnd = (box: DOMRect) => Math.max(...boxes.filter((other) => other.top < box.bottom && other.bottom > box.top).map((other) => other.right));
      return Math.max(...boxes.map((box) => right - rowEnd(box)));
    });
    expect(gap).toBeLessThanOrEqual(1);
  } finally {
    await forget(ids);
  }
});

test('picks jobs on the board, moves them together, and undoes the move', async ({ page }) => {
  const ids = await seedJobs('bulk-board', ['Bulkco Alpha', 'Bulkco Beta', 'Bulkco Gamma', 'Bulkco Delta']);
  try {
    await page.goto(`${server()}/board`);
    // The search narrows what "select all" means.
    await page.getByLabel('Search jobs').fill('Bulkco');
    await page.getByLabel('Select Bulkco Alpha').check();
    await page.getByLabel('Select Bulkco Gamma').click({ modifiers: ['Shift'] });
    await expect(page.getByText('3 selected')).toBeVisible();

    await page.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(page.getByText('3 jobs moved to Interviewing.')).toBeVisible();
    await expect(page.getByText('selected')).toBeHidden();
    await expect.poll(() => statuses(ids)).toEqual({
      'bulk-board-0': 'interviewing', 'bulk-board-1': 'interviewing', 'bulk-board-2': 'interviewing', 'bulk-board-3': 'applied',
    });
    await expect(stageCount(page, 'Interviewing')).toHaveText('3');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Moved 3 jobs back.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, 'applied'])));

    // Ctrl+A picks what the search shows, and Escape lets go.
    await page.getByLabel('Select Bulkco Delta').focus();
    await page.keyboard.press('Control+A');
    await expect(page.getByText('4 selected')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('4 selected')).toBeHidden();
  } finally {
    await forget(ids);
  }
});

test('bulk Undo takes the timeline entry back and tells how many jobs changed again', async ({ page }) => {
  const ids = await seedJobs('bulk-undo', ['Bulkundo One', 'Bulkundo Two', 'Bulkundo Three']);
  const historyOf = async (id: string) => {
    const changes = await pullAllChanges(server(), process.env.E2E_TOKEN!);
    return changes.findLast((change) => change.job?.id === id)?.job?.history?.map((entry) => entry.status);
  };
  try {
    await page.goto(`${server()}/board?q=Bulkundo`);
    await page.getByLabel('Select Bulkundo One').check();
    await page.getByLabel('Select Bulkundo Two').check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(page.getByText('2 jobs moved to Interviewing.')).toBeVisible();
    await expect.poll(() => historyOf(ids[1]!)).toEqual(['applied', 'interviewing']);

    // Another device moves Bulkundo Two away and back, so its own newer timeline entry must stay.
    await push({ kind: 'status', id: ids[1], status: 'offer', updatedAt: Date.now() + 60_000 });
    await push({ kind: 'status', id: ids[1], status: 'interviewing', updatedAt: Date.now() + 120_000 });

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Moved 1 job back. 1 job changed since, so it was left alone.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual({
      'bulk-undo-0': 'applied', 'bulk-undo-1': 'interviewing', 'bulk-undo-2': 'applied',
    });
    // The undone move is gone from the timeline; the newer sequence on the other job is kept whole.
    await expect.poll(() => historyOf(ids[0]!)).toEqual(['applied']);
    expect(await historyOf(ids[1]!)).toEqual(['applied', 'interviewing', 'offer', 'interviewing']);
  } finally {
    await forget(ids);
  }
});

test('marking a long column rejected moves every job in it, not just the preview', async ({ page }) => {
  const ids = await seedJobs('reject-column', Array.from({ length: 10 }, (_, i) => `Rejectco ${i + 1}`), 'interviewing');
  try {
    await page.goto(`${server()}/board?q=Rejectco`);
    const interviewing = page.getByRole('region', { name: 'Interviewing' });
    await expect(stageCount(page, 'Interviewing')).toHaveText('10');
    await interviewing.getByLabel('Select all in Interviewing').check();
    await expect(page.getByText('10 selected')).toBeVisible();

    await page.getByRole('button', { name: 'Mark rejected' }).click();
    await page.getByRole('button', { name: 'Today' }).click();
    await expect(page.getByText('10 jobs moved to Rejected.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, 'rejected'])));
    await expect(stageCount(page, 'Interviewing')).toHaveText('0');
    await expect(stageCount(page, 'Rejected')).toHaveText('10');
  } finally {
    await forget(ids);
  }
});

test('accepts every reply that has a job, together, and undoes it', async ({ page }) => {
  const ids = await seedJobs('bulk-reply', ['Replyco One', 'Replyco Two', 'Replyco Three']);
  try {
    const mail = [
      { id: 'bulk-mail-0', jobId: ids[0], subject: 'Replyco interview', kind: 'interview' },
      { id: 'bulk-mail-1', jobId: ids[1], subject: 'Replyco offer', kind: 'offer' },
      { id: 'bulk-mail-2', jobId: ids[2], subject: 'Replyco rejection', kind: 'rejected' },
    ];
    await tool('e2e-emails', [JSON.stringify(mail)]);

    await page.goto(server());
    await expect(page.getByRole('button', { name: /Replies to check/ })).toBeVisible();
    // Nothing changes until it is accepted.
    expect(await statuses(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, 'applied'])));

    await page.getByRole('button', { name: 'Select all' }).click();
    await page.getByRole('button', { name: 'Accept 3' }).click();
    await expect(page.getByText('3 replies accepted, 3 statuses changed.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual({ 'bulk-reply-0': 'interviewing', 'bulk-reply-1': 'offer', 'bulk-reply-2': 'rejected' });
    await expect(page.getByLabel(/Select reply:/)).toHaveCount(0);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('3 replies back in Replies to check.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, 'applied'])));
    await expect(page.getByLabel(/Select reply:/)).toHaveCount(3);

    // The heading switches to the compact summary, and both compact and collapsed are remembered.
    const repliesView = page.getByRole('group', { name: 'Replies to check view' });
    await page.getByRole('button', { name: /Replies to check/ }).click();
    await expect(repliesView.getByRole('button', { name: 'Compact' })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.getByRole('button', { name: /Replies to check/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('group', { name: 'Replies to check view' }).getByRole('button', { name: 'Compact' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('group', { name: 'Replies to check view' }).getByRole('button', { name: 'Collapsed' }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: /Replies to check/ })).toHaveAttribute('aria-expanded', 'false');
  } finally {
    // The emails are not tied to the jobs' lifetime, so later tests would still see them as replies.
    await tool('e2e-emails', ['--delete', JSON.stringify([0, 1, 2].map((i) => `bulk-mail-${i}`))]);
    await forget(ids);
  }
});

/** Files or removes mail rows for a test, which are not tied to any job's lifetime. */
const mailRows = (args: string[]) => tool('e2e-emails', args);

test('ignores one reply or found application with an Undo, and every reply opens its email in Gmail', async ({ page }) => {
  const mail = [
    { id: 'solo-mail-0', subject: 'Soloco interview', kind: 'interview' },
    { id: 'solo-mail-1', subject: 'Soloco offer', kind: 'offer' },
    { id: 'solo-found-0', company: 'Soloco', role: 'Engineer', subject: 'Soloco application', kind: 'received', state: 'found', from: 'Careers <jobs@soloco.example>' },
  ];
  await mailRows([JSON.stringify(mail)]);
  try {
    await page.clock.install();
    await page.goto(server());
    const reply = (subject: string) => page.locator('article.reply').filter({ has: page.getByRole('heading', { name: subject }) });
    await expect(reply('Soloco interview')).toBeVisible();

    // The excerpt is clamped, so each card says where to read the whole email.
    for (const row of mail.filter((m) => !m.state)) {
      await expect(reply(row.subject).getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute(
        'href', `https://mail.google.com/mail/#all/${row.id}`,
      );
    }
    await expect(reply('Soloco interview').getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute('target', '_blank');

    await reply('Soloco interview').getByRole('button', { name: 'Ignore' }).click();
    await expect(page.getByText('1 reply ignored.')).toBeVisible();
    await expect(reply('Soloco interview')).toHaveCount(0);
    // An Undo stays up until it is used or dismissed (WCAG 2.2.1), so the 10 seconds of a plain toast don't apply.
    await page.clock.fastForward(10_500);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Brought them back.')).toBeVisible();
    await expect(reply('Soloco interview')).toBeVisible();

    const found = page.locator('form.reply').filter({ has: page.getByRole('heading', { name: 'Soloco application' }) });
    await found.getByRole('button', { name: 'Ignore' }).click();
    await expect(page.getByText('1 application ignored.')).toBeVisible();
    await expect(found).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(found).toBeVisible();
  } finally {
    await mailRows(['--delete', JSON.stringify(mail.map((m) => m.id))]);
  }
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`keyboard focus never lands under the sticky chrome at ${viewport.width}px`, async ({ page }) => {
    const mail = Array.from({ length: 6 }, (_, i) => ({ id: `focus-mail-${i}`, subject: `Focusco ${i}`, kind: 'interview' }));
    await mailRows([JSON.stringify(mail)]);
    try {
      await page.setViewportSize(viewport);
      await page.goto(server());
      await expect(page.getByRole('heading', { name: 'Focusco 0' })).toBeVisible();
      await page.getByRole('heading', { name: 'Focusco 0' }).scrollIntoViewIfNeeded();
      // WCAG 2.4.11: a focused control may overlap the sticky bars, but never sit entirely under them.
      // Start at the bottom of the page and walk back up through the cards.
      await page.keyboard.press('End');
      const last = page.locator('article.reply').last().getByRole('button', { name: 'Ignore' });
      await last.focus();
      let walked = 0;
      for (let i = 0; i < 40; i++) {
        const hidden = await page.evaluate(async () => {
          // Focus can scroll with an animation: measure once the page has stopped moving.
          for (let still = 0, last = -1; still < 5; ) {
            await new Promise((done) => requestAnimationFrame(done));
            still = scrollY === last ? still + 1 : 0;
            last = scrollY;
          }
          const el = document.activeElement!;
          if (!el.closest('.content')) return null;
          const box = el.getBoundingClientRect();
          const bar = document.querySelector('.topbar')!.getBoundingClientRect();
          const tabs = document.querySelector('.sidebar nav');
          const tabsTop = tabs && getComputedStyle(tabs).position === 'fixed' ? tabs.getBoundingClientRect().top : innerHeight;
          return { y: scrollY, under: box.bottom <= bar.bottom || box.top >= tabsTop, box: [box.top, box.bottom], bar: bar.bottom, tabsTop, text: el.textContent?.slice(0, 20) };
        });
        if (!hidden) break;
        expect(hidden.under, JSON.stringify({ step: i, ...hidden })).toBe(false);
        walked++;
        await page.keyboard.press('Shift+Tab');
      }
      expect(walked).toBeGreaterThan(10);
    } finally {
      await mailRows(['--delete', JSON.stringify(mail.map((m) => m.id))]);
    }
  });
}

test('a reply card opens its whole saved excerpt in place, links to the message, and keeps its selection', async ({ page }) => {
  const ids = await seedJobs('reply-excerpt', ['Excerptco Long', 'Excerptco Other', 'Excerptco Short', 'Excerptco Medium']);
  // Past the 600-character cap, so the card says the rest is only in Gmail.
  const long = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: we would like to invite you to the next round.`).join(' ');
  const short = 'Thanks for applying. We will be in touch.';
  // Two lines on a wide screen, more on a phone, so the toggle follows how the quote wraps.
  const medium = 'We would like to invite you to a first call with the team next week. Tell us when you are free and we will send a link to the call.';
  const mail = [
    { id: 'reply-excerpt-long', jobId: ids[0], subject: 'Excerptco long reply', kind: 'received', excerpt: long },
    { id: 'reply-excerpt-other', jobId: ids[1], subject: 'Excerptco other reply', kind: 'interview', excerpt: long },
    { id: 'reply-excerpt-short', jobId: ids[2], subject: 'Excerptco short reply', kind: 'received', excerpt: short },
    { id: 'reply-excerpt-medium', jobId: ids[3], subject: 'Excerptco medium reply', kind: 'received', excerpt: medium },
  ];
  const emails = (args: string[]) => tool('e2e-emails', args);
  const card = (subject: string) => page.locator('article.reply').filter({ has: page.getByText(subject) });
  /** How much of the quote is out of sight: the two-line clamp hides all but two lines. */
  const hidden = (subject: string) => card(subject).locator('blockquote').evaluate((el) => el.scrollHeight - el.clientHeight);

  await emails([JSON.stringify(mail)]);
  try {
    await page.goto(server());
    const first = card('Excerptco long reply');
    const other = card('Excerptco other reply');
    const tiny = card('Excerptco short reply');
    await expect(first.locator('blockquote')).toBeVisible();
    await expect(tiny.locator('blockquote')).toHaveText(short);

    // Only a quote that the clamp actually cuts offers the rest: the short one has nothing to open.
    const toggle = first.getByRole('button', { name: /^Show (more|less)$/ });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText('Show more');
    await expect(toggle).toHaveAttribute('aria-controls', (await first.locator('blockquote').getAttribute('id'))!);
    await expect(tiny.getByRole('button', { name: /^Show (more|less)$/ })).toHaveCount(0);
    expect(await hidden('Excerptco long reply')).toBeGreaterThan(20);

    // The rest is only in Gmail, which the card says and links to, without leaving the tab.
    await expect(first.getByText('The saved excerpt is shortened. Open in Gmail for the full message.')).toBeVisible();
    await expect(tiny.getByText('The saved excerpt is shortened.')).toHaveCount(0);
    const link = first.getByRole('link', { name: 'Open in Gmail' });
    await expect(link).toHaveAttribute('href', 'https://mail.google.com/mail/#all/reply-excerpt-long');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(tiny.getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute(
      'href', 'https://mail.google.com/mail/#all/reply-excerpt-short',
    );

    // Opening one card is its own: the other long reply stays clamped until it is asked.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveText('Show less');
    expect(await hidden('Excerptco long reply')).toBe(0);
    await expect(other.getByRole('button', { name: /^Show (more|less)$/ })).toHaveAttribute('aria-expanded', 'false');
    expect(await hidden('Excerptco other reply')).toBeGreaterThan(20);
    await expect(first.locator('blockquote')).toContainText('Line 12');

    // The keyboard works it too, and closing puts the two lines back.
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText('Show more');
    expect(await hidden('Excerptco long reply')).toBeGreaterThan(20);

    // A narrow card wraps the quote onto more lines: the toggle follows how it lays out, not the text alone.
    const medium = card('Excerptco medium reply');
    await expect(medium.getByRole('button', { name: /^Show (more|less)$/ })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(medium.getByRole('button', { name: /^Show (more|less)$/ })).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(medium.getByRole('button', { name: /^Show (more|less)$/ })).toHaveCount(0);

    // A section folded when the page loaded is measured once it opens, so the rest is still offered.
    await page.evaluate(() => localStorage.setItem('jobfill:fold:today', JSON.stringify({ replies: false })));
    await page.reload();
    await expect(first).toBeHidden();
    await page.getByRole('button', { name: /Replies to check/ }).click();
    await expect(first.getByRole('button', { name: /^Show (more|less)$/ })).toBeVisible();
    await expect(tiny.getByRole('button', { name: /^Show (more|less)$/ })).toHaveCount(0);

    // Reading the card is not picking it, whether by the toggle or the Gmail link.
    const pick = first.getByLabel('Select reply: Excerptco long reply');
    await pick.check();
    await toggle.click();
    await expect(pick).toBeChecked();
    await page.context().route('https://mail.google.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Gmail</p>' }));
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toBe('https://mail.google.com/mail/#all/reply-excerpt-long');
    await popup.close();
    await page.context().unroute('https://mail.google.com/**');
    await expect(pick).toBeChecked();
    await expect(first.getByRole('button', { name: /^Show (more|less)$/ })).toHaveAttribute('aria-expanded', 'true');
  } finally {
    await emails(['--delete', JSON.stringify(mail.map((row) => row.id))]);
    await forget(ids);
  }
});

test('a job’s filed emails link to Gmail from the job page', async ({ page }) => {
  const ids = await seedJobs('gmail-link', ['Mailco']);
  const [id] = ids as [string];
  const mail = [{
    id: 'gmail-link-mail', jobId: id, subject: 'Mailco | Your application', kind: 'rejected', state: 'accepted',
    from: 'Careers <jobs@mailco.example>', excerpt: 'Unfortunately we are not moving forward.',
  }];
  const emails = (args: string[]) => tool('e2e-emails', args);
  await emails([JSON.stringify(mail)]);
  try {
    await page.goto(`${server()}/jobs/${id}`);
    await page.getByText('Mailco | Your application').click();
    // No connected mailbox in this test: the link leaves account choice to Gmail.
    const open = page.getByRole('link', { name: 'Open in Gmail' });
    await expect(open).toHaveAttribute('href', 'https://mail.google.com/mail/#all/gmail-link-mail');
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(page.getByRole('link', { name: 'Search Gmail' })).toHaveAttribute(
      'href', `https://mail.google.com/mail/#search/${encodeURIComponent('in:anywhere subject:"Mailco | Your application" from:jobs@mailco.example')}`,
    );
    await page.locator('.timeline').screenshot({ path: 'e2e/output/tools/job-page-gmail.png' });
  } finally {
    await emails(['--delete', JSON.stringify(['gmail-link-mail'])]);
    await forget(ids);
  }
});

test('date and status filters survive history navigation and limit a bulk move', async ({ page }) => {
  const prefix = 'filter-board';
  const recent = Date.now() - 3_600_000;
  const rows = [
    { id: `${prefix}-recent`, company: 'Filterco Recent', status: 'applied', appliedAt: recent },
    { id: `${prefix}-second`, company: 'Filterco Second', status: 'applied', appliedAt: recent - 60_000 },
    { id: `${prefix}-old`, company: 'Filterco Old', status: 'applied', appliedAt: recent - 42 * 86_400_000 },
    { id: `${prefix}-interview`, company: 'Filterco Interview', status: 'interviewing', appliedAt: recent },
  ];
  try {
    for (const row of rows) {
      await push({ kind: 'upsert', job: {
        ...row, title: 'Engineer', location: 'Berlin', url: '', urlKey: '', source: 'Email', notes: '',
        createdAt: row.appliedAt, updatedAt: recent, history: [{ status: row.status, at: row.appliedAt }],
      } });
    }
    await page.goto(`${server()}/board`);
    await page.getByLabel('Search jobs').fill('Filterco');
    await expect(page.getByText('4 of', { exact: false })).toBeVisible();

    await page.getByLabel('Select Filterco Old').check();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(page.getByLabel('Date range')).toBeVisible();
    await page.keyboard.press('/');
    await expect(page.getByLabel('Search jobs')).toBeFocused();
    await page.getByRole('checkbox', { name: 'Applied', exact: true }).check();
    await expect(page.getByLabel('Select Filterco Interview')).toHaveCount(0);
    await page.getByLabel('Date range').selectOption('7d');
    await expect(page.getByLabel('Select Filterco Old')).toHaveCount(0);
    await expect(page.getByText('1 selected')).toHaveCount(0);
    await expect(page).toHaveURL(/q=Filterco&status=applied&date=7d/);

    await page.goBack();
    await expect(page.getByLabel('Select Filterco Old')).toBeVisible();
    await page.goForward();
    await expect(page.getByLabel('Select Filterco Old')).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel('Search jobs')).toHaveValue('Filterco');

    // Leaving the list and coming back within the session brings the search and its results along.
    const main = page.getByRole('navigation', { name: 'Main' });
    await main.getByRole('link', { name: 'Home' }).click();
    await expect(page).toHaveURL(`${server()}/`);
    await main.getByRole('link', { name: 'Jobs' }).click();
    await expect(page.getByLabel('Search jobs')).toHaveValue('Filterco');
    await expect(page).toHaveURL(/q=Filterco/);
    await expect(page.getByLabel('Select Filterco Old')).toHaveCount(0);

    await page.getByLabel('Select Filterco Recent').check();
    await page.getByRole('button', { name: /^Select all \d+$/ }).click();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(page.getByText('2 jobs moved to Interviewing.')).toBeVisible();
    await expect(page.getByText('No jobs match.')).toBeVisible();
    await expect.poll(() => statuses(rows.map((row) => row.id))).toEqual({
      'filter-board-recent': 'interviewing', 'filter-board-second': 'interviewing',
      'filter-board-old': 'applied', 'filter-board-interview': 'interviewing',
    });
  } finally {
    await forget(rows.map((row) => row.id));
  }
});

test('a search kept for the session stays gone once Back returns to the unfiltered list', async ({ page }) => {
  const ids = await seedJobs('view-session', ['Sessionco One', 'Sessionco Two']);
  const search = page.getByLabel('Search jobs');
  try {
    await page.goto(`${server()}/board`);
    await search.fill('Sessionco One');
    await expect(page).toHaveURL(/q=Sessionco/);

    // Back is the owner undoing the search: the list is clean now, and coming back later keeps it clean.
    await page.goBack();
    await expect(search).toHaveValue('');
    const main = page.getByRole('navigation', { name: 'Main' });
    await main.getByRole('link', { name: 'Home' }).click();
    await main.getByRole('link', { name: 'Jobs' }).click();
    await expect(search).toHaveValue('');
  } finally {
    await forget(ids);
  }
});

test('each job’s timeline keeps its own search', async ({ page }) => {
  const now = Date.now();
  const day = 86_400_000;
  const suffix = now.toString(36);
  const job = (id: string, company: string) => ({
    kind: 'upsert',
    job: {
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'interviewing', notes: '',
      appliedAt: now - 4 * day, createdAt: now - 4 * day, updatedAt: now,
      history: [
        { status: 'applied', at: now - 4 * day }, { status: 'interviewing', at: now - 3 * day },
        { status: 'offer', at: now - 2 * day }, { status: 'interviewing', at: now - day },
      ],
    },
  });
  const a = `timeline-a-${suffix}`;
  const b = `timeline-b-${suffix}`;
  await push(job(a, 'Timeline Alpha'));
  await push(job(b, 'Timeline Bravo'));
  try {
    await page.goto(`${server()}/jobs/${a}`);
    await page.getByLabel('Search job history').fill('Offer');
    await expect(page).toHaveURL(/history-q=Offer/);

    // Another job's timeline is another list, so its search starts empty.
    await page.goto(`${server()}/jobs/${b}`);
    await expect(page.getByLabel('Search job history')).toHaveValue('');
    // And the first job still has its own.
    await page.goto(`${server()}/jobs/${a}`);
    await expect(page.getByLabel('Search job history')).toHaveValue('Offer');
  } finally {
    await forget([a, b]);
  }
});

test('a failed bulk move restores cards and shows a dismissible notice', async ({ page }) => {
  const ids = await seedJobs('bulk-failure', ['Rollbackco One', 'Rollbackco Two']);
  try {
    await page.goto(`${server()}/board?q=Rollbackco`);
    await page.getByLabel('Select Rollbackco One').check();
    await page.getByRole('button', { name: /^Select all \d+$/ }).click();
    await page.route('**/board?*', (route) => route.request().headers()['next-action'] ? route.abort() : route.continue());
    await page.getByLabel('Move selected jobs to').selectOption('interviewing');
    await expect(page.getByText('That didn’t save. Check your connection and try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dismiss' })).toBeVisible();
    await expect(stageCount(page, 'Applied')).toHaveText('2');
    await expect(stageCount(page, 'Interviewing')).toHaveText('0');
    expect(await statuses(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, 'applied'])));
  } finally {
    await forget(ids);
  }
});

test('typing during a bulk move keeps its confirmation and saves the search afterward', async ({ page }) => {
  const ids = await seedJobs('bulk-typing', ['Typingco One', 'Typingco Two']);
  try {
    await page.goto(`${server()}/board`);
    await page.getByLabel('Select Typingco One').check();
    await expect(page.getByText('1 selected')).toBeVisible();

    const held = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/board', async (route) => {
      if (route.request().headers()['next-action']) {
        held.resolve();
        await release.promise;
      }
      await route.continue();
    });

    try {
      await page.getByLabel('Move selected jobs to').selectOption('interviewing');
      await held.promise;
      await page.getByLabel('Search jobs').fill('Typingco');
      await expect(page.getByLabel('Sort jobs')).toBeDisabled();
      await page.clock.install();
      await page.clock.runFor(250);
      await expect(page).toHaveURL(/\/board$/);
    } finally {
      release.resolve();
    }

    await expect(page.getByText('1 job moved to Interviewing.')).toBeVisible();
    await page.clock.runFor(250);
    await expect(page).toHaveURL(/q=Typingco/);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(await statuses(ids)).toEqual({ 'bulk-typing-0': 'interviewing', 'bulk-typing-1': 'applied' });
  } finally {
    await forget(ids);
  }
});

test('reviews a found application’s emails in place, without adding it', async ({ page }) => {
  const day = 86_400_000;
  const now = Date.now() - 7 * day;
  const found = [
    {
      id: 'e2e-found-old', company: 'Initech', role: 'Developer', subject: 'Your application', kind: 'received',
      state: 'found', from: 'Careers <jobs@initech.example>', excerpt: 'We received your application and will be in touch.',
      receivedAt: now, wordsKind: 'rejected', phrase: 'für andere * entschieden',
    },
    {
      id: 'e2e-found-new', company: 'Initech', role: 'Developer', subject: 'Initech | Your application', kind: 'rejected',
      state: 'found', from: 'Careers <jobs@initech.example>', excerpt: 'Unfortunately we are not moving forward.',
      receivedAt: now + day, wordsKind: 'rejected', phrase: 'not moving forward',
    },
    {
      id: 'e2e-found-blank', company: 'Hooli', role: 'Engineer', subject: 'Interview at Hooli', kind: 'interview',
      state: 'found', from: '', excerpt: '', receivedAt: now + 2 * day,
    },
  ];
  const mail = (args: string[]) => tool('e2e-emails', args);

  await mail([JSON.stringify(found)]);
  const release = Promise.withResolvers<void>();
  await tool('e2e-home', ['gmail']);
  try {
    await page.goto(server());
    // Found applications set the headline, and the optional Gmail prompt comes after them when turned on.
    await expect(page.getByRole('heading', { name: '2 applications found in your email to review' })).toBeVisible();
    await expect(page.getByText('You’re all caught up')).toHaveCount(0);
    const lastFound = page.locator('form.reply').last();
    const prompt = page.locator('.prompt').filter({ has: page.getByRole('link', { name: 'Connect Gmail' }) });
    await expect(prompt).toBeVisible();
    expect(await prompt.evaluate((el, ref) => !!(ref.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING), await lastFound.elementHandle())).toBe(true);
    const card = page.locator('form.reply').filter({ has: page.getByText('Initech | Your application') });
    const blank = page.locator('form.reply').filter({ has: page.getByText('Interview at Hooli') });
    await expect(card.getByText('Word matching reads one of these emails differently.')).toBeVisible();
    // The explicit Add action does not depend on opening the review.
    await expect(card.getByRole('button', { name: 'Add as rejected' })).toBeEnabled();
    // The list stays narrow: no excerpt is on screen until the review is opened.
    await expect(card.getByText('We received your application')).toHaveCount(0);

    // Edits survive opening the review, which is not a confirmation.
    await card.getByLabel('Company').fill('Initech Labs');
    await page.route('**/*', async (route) => {
      if (route.request().headers()['next-action']) await release.promise;
      await route.continue();
    });
    await card.getByRole('button', { name: 'Review emails' }).click();
    await expect(card.getByText('Loading emails…')).toBeVisible();
    release.resolve();
    await expect(card.getByText('Sets status: rejected')).toBeVisible();
    await page.unroute('**/*');
    await expect(card.getByLabel('Company')).toHaveValue('Initech Labs');

    const items = card.locator('.evidence-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Initech | Your application');
    await expect(items.nth(0)).toHaveAttribute('data-deciding', 'true');
    await expect(items.nth(1)).not.toHaveAttribute('data-deciding', 'true');
    await expect(items.nth(1)).toContainText('Word matching reads this as rejection');
    await expect(items.nth(1)).toContainText('für andere … entschieden');
    await expect(items.nth(1)).toContainText('We received your application');

    // No connected mailbox in this test: the link leaves account choice to Gmail.
    const link = items.nth(0).getByRole('link', { name: 'Open in Gmail' });
    await expect(link).toHaveAttribute('href', 'https://mail.google.com/mail/#all/e2e-found-new');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(items.nth(1).getByRole('link', { name: 'Search Gmail' })).toHaveAttribute(
      'href', `https://mail.google.com/mail/#search/${encodeURIComponent('in:anywhere subject:"Your application" from:jobs@initech.example')}`,
    );
    await page.context().route('https://mail.google.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Gmail</p>' }));
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toBe('https://mail.google.com/mail/#all/e2e-found-new');
    await popup.close();
    await page.context().unroute('https://mail.google.com/**');
    // The review is still open, and the card was not submitted.
    await expect(card.getByText('Sets status: rejected')).toBeVisible();
    await expect(card).toBeVisible();

    await blank.getByRole('button', { name: 'Review email' }).click();
    await expect(blank.getByText('No excerpt was saved for this email.')).toBeVisible();
    await expect(blank.getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute(
      'href', 'https://mail.google.com/mail/#all/e2e-found-blank',
    );

    // A narrow viewport keeps the evidence and its link readable.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const phone = page.locator('form.reply').filter({ has: page.getByText('Initech | Your application') });
    // The disclosure is a button, so the keyboard opens it too.
    await phone.getByRole('button', { name: 'Review emails' }).focus();
    await page.keyboard.press('Enter');
    await expect(phone.getByText('Sets status: rejected')).toBeVisible();
    await expect(phone.getByRole('link', { name: 'Open in Gmail' }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    // Flagged cards stay out of the bulk Add.
    await phone.getByLabel(/Select Initech/).check();
    await expect(page.getByText('1 application won’t be added: no company name, or flagged.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add 0' })).toBeDisabled();

    // Nothing was added: after a reload the card is still waiting.
    await page.reload();
    await expect(page.locator('form.reply').filter({ has: page.getByText('Initech | Your application') })).toBeVisible();
  } finally {
    release.resolve();
    await mail(['--delete', JSON.stringify(found.map((row) => row.id))]);
    await tool('e2e-home', ['--reset']);
  }
});

interface DatedJob { name: string; status?: string; daysAgo: number; updatedAgo?: number }

/** Puts jobs on the server with their own applied day and last change, as a device would. Returns their ids. */
async function seedDated(prefix: string, jobs: DatedJob[]) {
  const now = Date.now();
  const ids = jobs.map((_, i) => `${prefix}-${i}`);
  for (const [i, job] of jobs.entries()) {
    const status = job.status ?? 'applied';
    const appliedAt = now - job.daysAgo * 86_400_000;
    await push({ kind: 'upsert', job: {
      id: ids[i], company: job.name, title: 'Engineer', location: 'Berlin', url: '', urlKey: '', source: 'Email', status, notes: '',
      appliedAt, createdAt: appliedAt, updatedAt: now - (job.updatedAgo ?? 0), history: [{ status, at: appliedAt }],
    } });
  }
  return ids;
}

const jobTable = (page: Page) => page.getByRole('table', { name: 'Jobs' });
/** The companies the table lists, top to bottom. Waits for the table first: a page that has just loaded draws the board for a moment. */
async function listedCompanies(page: Page) {
  await jobTable(page).waitFor();
  return page.locator('.job-table[aria-label="Jobs"] tbody .row-link').evaluateAll(
    (links) => links.map((link) => link.getAttribute('aria-label')!.split(',')[0]!),
  );
}

/** Opens the board in the List layout, the way an owner picks it. */
async function openList(page: Page, query: string) {
  await page.goto(`${server()}/board?${query}`);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
  await expect(jobTable(page)).toBeVisible();
}

test('the list layout opens on the newest application, is remembered per browser, and keeps a chosen sort', async ({ page }) => {
  // Last change runs the other way round, so the old default (recently updated) would list them Old, Mid, New.
  const ids = await seedDated('layout-list', [
    { name: 'Layoutco Old', daysAgo: 9, updatedAgo: 0 },
    { name: 'Layoutco New', daysAgo: 0, updatedAgo: 2_000 },
    { name: 'Layoutco Mid', daysAgo: 4, updatedAgo: 1_000 },
  ]);
  const sort = page.getByLabel('Sort jobs');
  try {
    await page.goto(`${server()}/board?q=Layoutco`);
    await expect(page.getByRole('region', { name: 'Applied' })).toBeVisible();
    await expect(jobTable(page)).toHaveCount(0);
    await expect(sort.locator('option:checked')).toHaveText('Newest applied');
    await expect(page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
    await expect(jobTable(page)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Applied' })).toHaveCount(0);
    expect(await listedCompanies(page)).toEqual(['Layoutco New', 'Layoutco Mid', 'Layoutco Old']);
    await expect(jobTable(page).getByRole('columnheader')).toHaveText(['', 'Company', 'Role', 'Location', 'Status', 'Applied', 'Last activity', 'Source']);

    // The choice stays in this browser's storage and survives a reload.
    await page.reload();
    await expect(jobTable(page)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('jobfill:view'))).toBe('list');
    expect(await listedCompanies(page)).toEqual(['Layoutco New', 'Layoutco Mid', 'Layoutco Old']);

    // A chosen sort wins over the default, in the list and in the address.
    await sort.selectOption('activity');
    await expect(page).toHaveURL(/sort=activity/);
    expect(await listedCompanies(page)).toEqual(['Layoutco Old', 'Layoutco Mid', 'Layoutco New']);
    await page.goto(`${server()}/board?q=Layoutco&sort=company`);
    expect(await listedCompanies(page)).toEqual(['Layoutco Mid', 'Layoutco New', 'Layoutco Old']);
    await expect(sort.locator('option:checked')).toHaveText('Company A–Z');
    await sort.selectOption('');
    await expect(page).not.toHaveURL(/sort=/);
    expect(await listedCompanies(page)).toEqual(['Layoutco New', 'Layoutco Mid', 'Layoutco Old']);

    // A link that names the default sort shows it as the default, not as a chosen one.
    await page.goto(`${server()}/board?q=Layoutco&sort=applied`);
    await expect(sort.locator('option:checked')).toHaveText('Newest applied');
    await expect(page.getByRole('button', { name: 'Remove Sort: Newest applied' })).toHaveCount(0);

    // Any stored value that is not a layout reads as the board.
    for (const bad of ['kanban', 'LIST', '', '{"layout":"list"}']) {
      await page.evaluate((value) => localStorage.setItem('jobfill:view', value), bad);
      await page.reload();
      await expect(page.getByRole('region', { name: 'Applied' }), `stored ${JSON.stringify(bad)}`).toBeVisible();
      await expect(jobTable(page)).toHaveCount(0);
    }

    // A row opens its job from anywhere in it, not only from the name.
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
    // The link's box covers the row, so click the cell's spot on screen rather than the cell, which the link sits over.
    const cell = (await jobTable(page).getByRole('row', { name: /Layoutco Mid/ }).locator('.col-activity').boundingBox())!;
    await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await expect(page).toHaveURL(`${server()}/jobs/${ids[2]}`);
  } finally {
    await forget(ids);
  }
});

test('revealing the list status arrow keeps the picker and its neighboring cell in place', async ({ page }) => {
  await openList(page, new URLSearchParams({ q: seedJob.company }).toString());
  const row = jobTable(page).getByRole('row', { name: new RegExp(seedJob.company) });
  const status = row.getByRole('combobox');
  const applied = row.locator('.col-applied');
  await page.getByRole('heading', { name: 'Jobs', exact: true }).hover();
  const dimensions = async () => ({ status: await status.boundingBox(), applied: await applied.boundingBox() });
  const before = await dimensions();
  await expect(status).toHaveCSS('background-image', 'none');

  await status.hover();
  await expect(status).not.toHaveCSS('background-image', 'none');
  expect(await dimensions()).toEqual(before);

  await page.getByRole('heading', { name: 'Jobs', exact: true }).hover();
  await status.focus();
  await expect(status).not.toHaveCSS('background-image', 'none');
  expect(await dimensions()).toEqual(before);
});

test('filters and search narrow the list, and its count follows', async ({ page }) => {
  const ids = await seedDated('layout-filter', [
    { name: 'Listfilter Alpha', daysAgo: 1 },
    { name: 'Listfilter Beta', daysAgo: 2, status: 'rejected' },
    { name: 'Listfilter Gamma', daysAgo: 3, status: 'interviewing' },
  ]);
  try {
    await openList(page, 'q=Listfilter');
    expect(await listedCompanies(page)).toEqual(['Listfilter Alpha', 'Listfilter Beta', 'Listfilter Gamma']);

    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Rejected', exact: true }).check();
    expect(await listedCompanies(page)).toEqual(['Listfilter Beta']);
    await expect(page.getByRole('status').filter({ hasText: /^1 of \d+ jobs$/ })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Rejected', exact: true }).uncheck();
    await expect(jobTable(page).getByRole('row')).toHaveCount(4);

    await page.getByLabel('Search jobs').fill('Listfilter Gamma');
    await expect(page).toHaveURL(/q=Listfilter\+Gamma|q=Listfilter%20Gamma/);
    expect(await listedCompanies(page)).toEqual(['Listfilter Gamma']);

    // Nothing matches: the list gives way to the same empty note the board shows.
    await page.getByLabel('Search jobs').fill('Listfilter Nothing');
    await expect(page.getByText('No jobs match.')).toBeVisible();
    await expect(jobTable(page)).toHaveCount(0);
  } finally {
    await forget(ids);
  }
});

test('picking in the list follows its rows top to bottom, across stages', async ({ page }) => {
  const ids = await seedDated('layout-order', [
    { name: 'Orderco 0', daysAgo: 0 },
    { name: 'Orderco 1', daysAgo: 1, status: 'rejected' },
    { name: 'Orderco 2', daysAgo: 2 },
    { name: 'Orderco 3', daysAgo: 3, status: 'interviewing' },
    { name: 'Orderco 4', daysAgo: 4 },
    { name: 'Orderco 5', daysAgo: 5, status: 'withdrawn' },
  ]);
  try {
    await openList(page, 'q=Orderco');
    expect(await listedCompanies(page)).toEqual(['Orderco 0', 'Orderco 1', 'Orderco 2', 'Orderco 3', 'Orderco 4', 'Orderco 5']);

    // On the board a range from 0 to 2 would skip the rejected job in its own column; in the list it is the row between.
    await page.getByLabel('Select Orderco 0').check();
    await page.getByLabel('Select Orderco 2').click({ modifiers: ['Shift'] });
    await expect(page.getByText('3 selected')).toBeVisible();
    await expect(page.getByLabel('Select Orderco 1')).toBeChecked();
    await expect(page.getByLabel('Select Orderco 3')).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByText('3 selected')).toBeHidden();

    // Ctrl+A and select all take the rows on screen. Clearing the old search forgets it for the session;
    // an unfiltered list keeps Withdrawn folded, so look at the whole list for the fold.
    await page.getByLabel('Search jobs').fill('');
    await expect(page).not.toHaveURL(/q=/);
    await page.goto(`${server()}/board`);
    const ours = async () => (await listedCompanies(page)).filter((name) => name.startsWith('Orderco'));
    expect(await ours()).toEqual(['Orderco 0', 'Orderco 1', 'Orderco 2', 'Orderco 3', 'Orderco 4']);
    const onScreen = (await listedCompanies(page)).length;
    await page.getByLabel('Select Orderco 4').focus();
    await page.keyboard.press('Control+A');
    await expect(page.getByText(`${onScreen} selected`)).toBeVisible();
    await page.keyboard.press('Escape');
    await jobTable(page).getByRole('button', { name: /^Withdrawn/ }).click();
    await expect(jobTable(page).getByRole('row', { name: /Orderco 5/ })).toBeVisible();
    await page.getByLabel('Select all shown jobs').check();
    await expect(page.getByText(`${onScreen + 1} selected`)).toBeVisible();
    await page.getByLabel('Select all shown jobs').uncheck();
    await expect(page.getByText(`${onScreen + 1} selected`)).toBeHidden();
    await jobTable(page).getByRole('button', { name: /^Withdrawn/ }).click();

    // A bulk action takes exactly the rows that were picked.
    await page.getByLabel('Select Orderco 2').check();
    await page.getByLabel('Select Orderco 4').click({ modifiers: ['Shift'] });
    await expect(page.getByText('3 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Mark rejected' }).click();
    await page.getByRole('button', { name: 'Today' }).click();
    await expect(page.getByText('3 jobs moved to Rejected.')).toBeVisible();
    await expect.poll(() => statuses(ids)).toEqual({
      'layout-order-0': 'applied', 'layout-order-1': 'rejected', 'layout-order-2': 'rejected',
      'layout-order-3': 'rejected', 'layout-order-4': 'rejected', 'layout-order-5': 'withdrawn',
    });
  } finally {
    await forget(ids);
  }
});

test('the list fits a phone without sideways scrolling and keeps the role under the company', async ({ page }) => {
  const ids = await seedDated('layout-phone', [{ name: 'Phoneco Long Company Name GmbH', daysAgo: 2 }, { name: 'Phoneco Two', daysAgo: 3 }]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await openList(page, 'q=Phoneco');
    const row = jobTable(page).getByRole('row', { name: /Phoneco Two/ });
    await expect(row.locator('.row-role')).toBeVisible();
    await expect(row.locator('.col-role')).toBeHidden();
    await expect(row.locator('.col-source')).toBeHidden();
    await expect(row.getByLabel('Status of Phoneco Two')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(await page.locator('.table-wrap').evaluate((wrap) => wrap.scrollWidth <= wrap.clientWidth + 1)).toBe(true);
  } finally {
    await forget(ids);
  }
});

test('Ctrl+A in the list’s mail rejections picks only those rows, not jobs', async ({ page }) => {
  const ids = await seedDated('layout-mail-picks', [{ name: 'Findpick Job', daysAgo: 0 }]);
  const mail = [
    { id: 'layout-mail-picks-a', company: 'Findpick Mail A', role: 'Engineer', subject: 'Application update A', kind: 'rejected', state: 'found', receivedAt: Date.now() },
    { id: 'layout-mail-picks-b', company: 'Findpick Mail B', role: 'Developer', subject: 'Application update B', kind: 'rejected', state: 'found', receivedAt: Date.now() - 1000 },
  ];
  const emails = (args: string[]) => tool('e2e-emails', args);
  await emails([JSON.stringify(mail)]);
  try {
    await openList(page, 'q=Findpick');
    await expect(jobTable(page).getByLabel('Select Findpick Job')).toBeVisible();
    const first = page.getByLabel('Select Findpick Mail A from your email');
    await expect(first).toBeVisible();
    await first.focus();
    await page.keyboard.press('Control+A');
    await expect(first).toBeChecked();
    await expect(page.getByLabel('Select Findpick Mail B from your email')).toBeChecked();
    await expect(page.getByLabel('Select Findpick Job')).not.toBeChecked();
    await expect(page.getByRole('region', { name: 'Selected rejections from your email' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected jobs' })).toHaveCount(0);
    await expect(page.getByText('2 selected')).toBeVisible();
  } finally {
    await emails(['--delete', JSON.stringify(mail.map((row) => row.id))]);
    await forget(ids);
  }
});

const viewedPath = (id: string) => `/api/jobs/${id}/viewed`;
const waitingMail = (id: string, jobId: string, subject: string) => ({ id, jobId, subject, kind: 'interview' });

test('Today’s Gmail line tells never connected, stale and needs reconnecting apart, with a way back', async ({ page }) => {
  const ids = await seedJobs('gmail-health', ['Healthco']);
  const gmail = (args: string[]) => tool('e2e-gmail', args);
  const panel = () => page.getByRole('region', { name: 'Gmail connection' });
  await tool('e2e-home', ['gmail']);
  try {
    // Google no longer accepts the token: the last successful read is still named, and the way out is here.
    await gmail([JSON.stringify({
      needsReauth: true, problem: 'Google no longer accepts this connection.',
      lastSuccessAt: Date.now() - 5 * 60_000, lastRunAt: Date.now(),
    })]);
    await page.goto(`${server()}/`);
    await expect(panel()).toContainText('Needs reconnecting');
    await expect(panel().getByRole('alert')).toContainText('Google no longer accepts this connection.');
    await expect(panel()).toContainText(/Last successful check/);
    await expect(panel()).toContainText('catches up on what arrived while it couldn’t check');
    await expect(panel().getByRole('link', { name: 'Reconnect Gmail' })).toHaveAttribute('href', '/api/gmail/connect');
    await expect(panel().getByRole('link', { name: 'Gmail settings' })).toHaveAttribute('href', '/settings?tab=connection#gmail-h');
    // Settings offers the same reconnect, and says what it will read again.
    await page.goto(`${server()}/settings?tab=connection`);
    await expect(page.getByRole('link', { name: 'Reconnect Gmail' })).toHaveAttribute('href', '/api/gmail/connect');
    await expect(page.getByRole('region', { name: 'Gmail' })).toContainText('Last successful check');

    // Connected, but no check has succeeded for hours: it does not claim to be watching.
    await gmail([JSON.stringify({ lastSuccessAt: Date.now() - 7 * 3_600_000, lastRunAt: Date.now() - 3_600_000 })]);
    await page.goto(`${server()}/`);
    await expect(panel()).toContainText('not checking');
    await expect(panel()).toContainText(/Last successful check (today|yesterday)\./);

    // Nothing recorded at all: the line says Gmail isn’t connected rather than implying it was read.
    await gmail(['--clear']);
    await page.goto(`${server()}/`);
    await expect(panel()).toContainText('Gmail isn’t connected');
    await expect(panel().getByRole('link', { name: 'Connect Gmail' })).toHaveAttribute('href', '/api/gmail/connect');
    await expect(panel().getByRole('link', { name: 'Reconnect Gmail' })).toHaveCount(0);
  } finally {
    await gmail(['--clear']);
    await forget(ids);
    await tool('e2e-home', ['--reset']);
  }
});

test('a refused Gmail connection is on Today even with no jobs left', async ({ page }) => {
  const hidden = (await tool('e2e-jobs', ['--hide'])).stdout.trim();
  await tool('e2e-home', ['gmail']);
  try {
    await tool('e2e-gmail', [JSON.stringify({ needsReauth: true, problem: 'Google no longer accepts this connection.' })]);
    await page.goto(`${server()}/`);
    await expect(page.getByRole('heading', { name: 'Start your job list' })).toBeVisible();
    const panel = page.getByRole('region', { name: 'Gmail connection' });
    await expect(panel).toContainText('Needs reconnecting');
    await expect(panel.getByRole('link', { name: 'Reconnect Gmail' })).toHaveAttribute('href', '/api/gmail/connect');
  } finally {
    await tool('e2e-gmail', ['--clear']);
    await tool('e2e-jobs', ['--show', hidden]);
    await tool('e2e-home', ['--reset']);
  }
});

test('a reply since the last visit is marked on Today and the board, and opening the job clears it', async ({ page }) => {
  const ids = await seedJobs('new-reply', ['Replymark Co']);
  const [id] = ids as [string];
  const mail = [waitingMail('new-reply-mail', id, 'Replymark Co interview')];
  await tool('e2e-emails', [JSON.stringify(mail)]);
  const waiting = page.getByRole('region', { name: /Waiting to hear/ });
  const waitingRow = () => waiting.getByRole('listitem').filter({ hasText: 'Replymark Co' });
  const boardCard = () => page.locator('.board .card').filter({ hasText: 'Replymark Co' });
  try {
    await page.goto(`${server()}/`);
    await expect(waitingRow().getByText('New reply')).toBeVisible();

    await page.goto(`${server()}/board?q=Replymark`);
    await expect(boardCard().getByText('New reply')).toBeVisible();
    // The marker is display only: the reply is still waiting and the status is untouched.
    expect(await statuses([id])).toEqual({ [id]: 'applied' });

    // Opening the job is the owner looking at it. The marker goes; the reply and the status stay.
    const marked = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname === viewedPath(id));
    await boardCard().getByRole('link', { name: /Replymark Co/ }).click();
    await marked;
    await expect(page.getByRole('heading', { name: 'Engineer' })).toBeVisible();

    // Back to the board, and a client-side trip to Today and back, all show it already cleared.
    await page.goBack();
    await expect(boardCard().getByText('New reply')).toHaveCount(0);
    const main = page.getByRole('navigation', { name: 'Main' });
    await main.getByRole('link', { name: 'Home' }).click();
    await expect(waitingRow().getByText('New reply')).toHaveCount(0);
    // The reply itself is untouched: it is still waiting to be checked, and the status is the same.
    await expect(page.getByRole('region', { name: /Replies to check \d/ })).toContainText('Replymark Co interview');
    await main.getByRole('link', { name: 'Jobs' }).click();
    await expect(boardCard().getByText('New reply')).toHaveCount(0);
    expect(await statuses([id])).toEqual({ [id]: 'applied' });
  } finally {
    await tool('e2e-emails', ['--delete', JSON.stringify(mail.map((row) => row.id))]);
    await forget(ids);
  }
});

test('a saved search that hides a new reply leaves it marked until it is shown', async ({ page }) => {
  const now = Date.now();
  const suffix = now.toString(36);
  const id = `hidden-reply-${suffix}`;
  const mailId = `hidden-mail-${suffix}`;
  const statuses = ['applied', 'interviewing', 'offer', 'interviewing'];
  await push({ kind: 'upsert', job: {
    id, company: 'Hiddenco', title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'interviewing', notes: '',
    appliedAt: now - 4 * 86_400_000, createdAt: now - 4 * 86_400_000, updatedAt: now,
    history: statuses.map((status, i) => ({ status, at: now - (4 - i) * 86_400_000 })),
  } });
  const visits: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === viewedPath(id)) visits.push(request.method());
  });
  const main = page.getByRole('navigation', { name: 'Main' });
  const card = page.locator('.board .card').filter({ hasText: 'Hiddenco' });
  const search = page.getByLabel('Search job history');
  try {
    await page.goto(`${server()}/jobs/${id}`);
    await search.fill('Offer');
    await expect(page).toHaveURL(/history-q=Offer/);
    await main.getByRole('link', { name: 'Jobs' }).click();

    await tool('e2e-emails', [JSON.stringify([waitingMail(mailId, id, 'Interview on Monday')])]);
    // Back on the job by its own link: the saved search returns and the reply is not on screen.
    await page.reload();
    await card.getByRole('link', { name: /Hiddenco/ }).click();
    await expect(search).toHaveValue('Offer');
    await expect(page.getByText('Interview on Monday')).toHaveCount(0);
    await main.getByRole('link', { name: 'Jobs' }).click();
    await expect(card.getByText('New reply')).toBeVisible();
    // The same after a full load, where the search is restored after the first paint.
    await page.goto(`${server()}/jobs/${id}`);
    await expect(search).toHaveValue('Offer');
    await expect(page.getByText('Interview on Monday')).toHaveCount(0);
    expect(visits).toEqual([]);

    // Clearing the search puts the reply on screen, which is when it counts as seen.
    const answered = page.waitForResponse((response) => new URL(response.url()).pathname === viewedPath(id));
    await search.fill('');
    await expect(page.getByText('Interview on Monday')).toBeVisible();
    expect((await answered).status()).toBe(204);
    await main.getByRole('link', { name: 'Jobs' }).click();
    await expect(card).toBeVisible();
    await expect(card.getByText('New reply')).toHaveCount(0);
  } finally {
    await tool('e2e-emails', ['--delete', JSON.stringify([mailId])]);
    await forget([id]);
  }
});

test.describe('coarse pointer controls', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the View toggle is at least 40px high on a touch screen', async ({ page }) => {
    await page.goto(`${server()}/board`);
    const toggle = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' });
    await expect(toggle).toBeVisible();
    const box = await toggle.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(40);
  });

  test('fold headings, calendar arrows, breadcrumbs and the brand meet the 44px touch target', async ({ page }) => {
    await page.goto(server());
    const fold = page.locator('.fold').first();
    await expect(fold).toBeVisible();
    expect((await fold.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await page.goto(`${server()}/calendar`);
    for (const name of ['Previous month', 'Next month']) {
      expect((await page.getByRole('button', { name }).boundingBox())!.width).toBeGreaterThanOrEqual(44);
    }

    await page.goto(`${server()}/jobs/new`);
    expect((await page.locator('.crumbs a').first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.locator('.wordmark').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
