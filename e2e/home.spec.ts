import { deleteEmails, deleteProposals, forgetJobs, insertEmails, insertProposals, pool } from './db';
import { expect, test } from './test';
import { seedJob } from './seed';
import { forget, push, server } from './sync';

const DAY = 86_400_000;

function appliedJob(id: string, company: string, at: number) {
  return {
    kind: 'upsert',
    job: {
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
      appliedAt: at, createdAt: at, updatedAt: at, history: [{ status: 'applied', at }],
    },
  };
}

test('Tailwind spacing on Home follows the 4px design scale, not the 14px root rem', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${server()}/`);
  const connect = page.getByRole('region', { name: 'Gmail isn’t connected' }).getByRole('link', { name: 'Connect Gmail' });
  // px-3 is 12px, and h-8 is 32px.
  await expect(connect).toHaveCSS('padding-left', '12px');
  expect((await connect.boundingBox())!.height).toBe(32);
});

test('Home has almost no layout shift at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
        if (!shift.hadRecentInput && typeof shift.value === 'number') w.__cls += shift.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`${server()}/`);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
  expect(cls, `Home CLS at 390px: ${cls}`).toBeLessThanOrEqual(0.05);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('wide screens use the balanced grids and every layout stays inside the viewport', async ({ page }) => {
  const paths = ['/', '/analytics', '/calendar', '/board', `/jobs/${seedJob.id}`];
  for (const width of [390, 1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of paths) {
      await page.goto(`${server()}${path}`);
      await expect(page.locator('h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }

  await page.goto(`${server()}/analytics`);
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  const analyticsPanels = await page.locator('section[aria-labelledby]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const title = node.querySelector('h2')?.textContent?.trim() ?? '';
    if (!['What came back', 'Sources', 'Average time in stage'].includes(title)) return [];
    const box = node.getBoundingClientRect();
    return [{ title, top: Math.round(box.top), left: Math.round(box.left) }];
  }));
  expect(analyticsPanels).toHaveLength(3);
  expect(new Set(analyticsPanels.map((panel) => panel.top)).size, 'Analytics panels share a row').toBe(1);
  expect(new Set(analyticsPanels.map((panel) => panel.left)).size, 'Analytics panels sit side by side').toBe(3);

  await page.goto(`${server()}/jobs/${seedJob.id}`);
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Timeline', exact: true })).toHaveAttribute('aria-current', 'page');
  const jobColumns = await page.locator('section[aria-labelledby]:visible').evaluateAll((nodes) => [...new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().left)))]);
  expect(jobColumns.length, 'Job detail panels sit in two columns').toBe(2);

  await page.setViewportSize({ width: 1280, height: 900 });
});

test('an answer takes 52px beside a mouse, and on a phone its action shares the line with the name', async ({ page }) => {
  const run = Date.now().toString(36);
  const id = `home-dense-${run}`;
  const mail = `home-dense-mail-${run}`;
  await push(appliedJob(id, 'Columnco Dense', Date.now() - 5 * DAY));
  await insertEmails([{ id: mail, jobId: id, subject: 'Rejection', kind: 'rejected' }]);
  const row = page.locator('#replies-list > li').filter({ hasText: 'Columnco Dense' });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${server()}/`);
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(53);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${server()}/`);
      const name = (await row.getByRole('link', { name: 'Columnco Dense' }).boundingBox())!;
      const action = (await row.getByRole('button', { name: /^Confirm/ }).boundingBox())!;
      const opener = (await row.getByRole('button', { name: /^Read email/ }).boundingBox())!;
      expect(action.x, `beside the name at ${width}px`).toBeGreaterThan(name.x);
      expect(action.y, `on the name's line at ${width}px`).toBeLessThan(name.y + name.height);
      expect(opener.y, `the sentence under both at ${width}px`).toBeGreaterThan(action.y + action.height);
    }
  } finally {
    await deleteEmails([mail]);
    await forget([id]);
  }
});

test('Home’s trails line up, a handled answer moves nothing, and search and sort live in the address', async ({ page }) => {
  const run = Date.now().toString(36);
  const ids = ['fresh', 'quiet', 'answered', 'talking'].map((name) => `home-${name}-${run}`);
  const [fresh, quiet, answered, talking] = ids as [string, string, string, string];
  const mail = [`home-reply-${run}`, `home-talk-${run}`];
  await push(appliedJob(fresh, 'Columnco Fresh', Date.now() - 2 * DAY));
  await push(appliedJob(quiet, 'Columnco Quiet', Date.now() - 20 * DAY));
  await push(appliedJob(answered, 'Columnco Verwaltungs- und Beteiligungsgesellschaft', Date.now() - 5 * DAY));
  await push(appliedJob(talking, 'Columnco Talking', Date.now() - 9 * DAY));
  await insertEmails([
    { id: mail[0]!, jobId: answered, subject: 'Interview', kind: 'interview' },
    { id: mail[1]!, jobId: talking, subject: 'Rejection', kind: 'rejected' },
  ]);
  const answers = page.locator('#replies-list > li').filter({ hasText: 'Columnco' });
  /** Where the name and the trail of each answer start, and how tall the page is above the waiting list. */
  const layout = () => answers.evaluateAll((rows) => rows.map((row) => [...row.children].slice(0, 2).map((part) => Math.round(part.getBoundingClientRect().left))));
  const waitingTop = () => page.locator('#waiting').evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY));
  const waiting = page.locator('#fresh-list > li, #quiet-list > li').filter({ hasText: 'Columnco' }).getByRole('link');
  try {
    for (const width of [1280, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${server()}/`);
      await expect(answers).toHaveCount(2);
      const [first, second] = await layout();
      expect(second, `columns at ${width}px`).toEqual(first);
      expect(first![1], `the trail sits beside the name at ${width}px`).toBeGreaterThan(first![0]!);
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${server()}/`);
      const [row] = await layout();
      expect(row![1], `one left edge at ${width}px`).toBe(row![0]);
      // The line that opens the email is the whole row wide, so its chevron sits at the end.
      const opener = answers.first().getByRole('button', { name: /^Read email/ });
      expect((await opener.boundingBox())!.width, `opener at ${width}px`).toBeGreaterThan(width - 60);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${server()}/`);
    const before = await waitingTop();
    await answers.first().getByRole('button', { name: /^Confirm/ }).click();
    await expect(answers.first().getByRole('button', { name: /^Undo/ })).toBeVisible();
    expect(await waitingTop(), 'nothing below moved').toBe(before);
    await expect(answers).toHaveCount(2);

    await expect(waiting).toHaveText(['Columnco Fresh', 'Columnco Quiet']);
    await page.getByLabel('Sort waiting jobs').selectOption('company');
    await page.getByLabel('Search waiting jobs').fill('columnco q');
    await expect(waiting).toHaveText(['Columnco Quiet']);
    await expect(page).toHaveURL(/home-q=columnco/);
    await page.reload();
    await expect(page.getByLabel('Search waiting jobs')).toHaveValue('columnco q');
    await expect(waiting).toHaveText(['Columnco Quiet']);
  } finally {
    await deleteEmails(mail);
    await forget(ids);
  }
});

test('found mail and agent suggestions share one line per decision and one set of columns', async ({ page }) => {
  const run = Date.now().toString(36);
  const mail = [`home-found-a-${run}`, `home-found-b-${run}`];
  const agent = `home-agent-${run}`;
  await insertEmails([
    { id: mail[0]!, subject: 'Application received', kind: 'received', state: 'found', company: `Edgeco ${run}`, role: 'Engineer' },
    { id: mail[1]!, subject: 'Your interview', kind: 'interview', state: 'found', company: `Lineco ${run}` },
  ]);
  await insertProposals([{ kind: 'add', company: `Rowco ${run}`, title: 'Engineer', tokenName: agent }]);
  const rows = page.locator('#found-list > li, #suggestions-list > li').filter({ hasText: run });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${server()}/`);
    await expect(rows).toHaveCount(3);
    const edges = await rows.evaluateAll((items) => items.map((li) => {
      const main = [...li.querySelectorAll(':scope > div:last-child > button')].at(-1)!;
      const parts = [li.children[0]!, li.children[1]!, main].map((part) => part.getBoundingClientRect());
      return { left: parts.slice(0, 2).map((box) => Math.round(box.left)), right: Math.round(parts[2]!.right), oneLine: parts[2]!.top < parts[0]!.bottom };
    }));
    expect(edges).toEqual(edges.map(() => ({ ...edges[0]!, oneLine: true })));
  } finally {
    await deleteEmails(mail);
    await deleteProposals([agent]);
  }
});

test('Accept all lists every suggestion, the hidden ones too, then applies them and moves the deleted job to Trash', async ({ page }) => {
  const run = Date.now().toString(36);
  const agent = `home-all-${run}`;
  const copy = `home-copy-${run}`;
  await push(appliedJob(copy, `Copyco ${run}`, Date.now() - 3 * DAY));
  const added = ['Aaco', 'Beco', 'Ceco', 'Deco'].map((name) => `${name} ${run}`);
  await insertProposals([
    ...added.map((company) => ({ kind: 'add' as const, company, title: 'Engineer', tokenName: agent })),
    { kind: 'delete', jobId: copy, tokenName: agent },
  ]);
  const live = async () => (await pool().query<{ company: string }>(
    'SELECT company FROM jobs WHERE company LIKE $1 AND deleted_at IS NULL ORDER BY company', [`% ${run}`],
  )).rows.map((row) => row.company);
  try {
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.goto(`${server()}/`);
    await expect(page.locator('#suggestions-list > li')).toHaveCount(4);
    await page.locator('#suggestions').getByRole('button', { name: 'Accept all' }).click();
    const dialog = page.getByRole('dialog', { name: 'Accept all 5 suggestions?' });
    await expect(dialog.getByRole('region', { name: 'Move to Trash 1' })).toContainText(`Copyco ${run}`);
    for (const company of added) await expect(dialog).toContainText(company);
    // The answer is in reach before scrolling, and leaving changes nothing.
    await expect(dialog.getByRole('button', { name: 'Accept 5' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#suggestions').getByRole('button', { name: 'Accept all' })).toBeFocused();
    expect(await live()).toEqual([`Copyco ${run}`]);

    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Accept 5' }).click();
    await expect(page.locator('.toast')).toContainText('5 suggestions accepted. 1 job is in Trash.');
    await expect(page.locator('#suggestions')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeFocused();
    expect(await live()).toEqual(added);
  } finally {
    await deleteProposals([agent]);
    const { rows } = await pool().query<{ id: string }>('SELECT id FROM jobs WHERE company LIKE $1', [`% ${run}`]);
    await forgetJobs(rows.map((row) => row.id));
  }
});

test('the owner drags Home’s sections into order, hides one, and finds it that way after a reload', async ({ page }) => {
  const job = `home-order-${Date.now().toString(36)}`;
  await push(appliedJob(job, 'Orderco', Date.now() - 2 * DAY));
  const dialog = page.getByRole('dialog', { name: 'Customize Home' });
  const customize = page.getByRole('button', { name: 'Customize' });
  const names = (list: string) => dialog.getByRole('region', { name: list }).locator('li').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-section')));
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${server()}/`);
    await customize.click();
    expect(await names('Sections')).toEqual(['replies', 'conversation', 'found', 'suggestions', 'waiting']);
    // The pointer drags the last section to the top.
    const grip = await dialog.getByRole('button', { name: 'Move Waiting to hear' }).boundingBox();
    const first = await dialog.getByRole('button', { name: 'Move Answers to confirm' }).boundingBox();
    await page.mouse.move(grip!.x + 10, grip!.y + 10);
    await page.mouse.down();
    await page.mouse.move(first!.x + 10, first!.y - 4, { steps: 8 });
    await page.mouse.up();
    expect(await names('Sections')).toEqual(['waiting', 'replies', 'conversation', 'found', 'suggestions']);
    // The arrow keys move a section too, and the focus goes with it.
    await dialog.getByRole('button', { name: 'Move Agent suggestions' }).focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await names('Sections')).toEqual(['waiting', 'replies', 'suggestions', 'conversation', 'found']);
    await expect(dialog.getByRole('button', { name: 'Move Agent suggestions' })).toBeFocused();
    await expect(dialog.getByRole('checkbox', { name: 'Show Answers to confirm' })).toHaveCount(0);
    await dialog.getByRole('checkbox', { name: 'Show Sent, last 14 days' }).uncheck();

    // A save that fails keeps the dialog and the new order.
    await page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await dialog.getByRole('button', { name: 'Save layout' }).click();
    await expect(dialog.getByRole('alert')).toContainText('That didn’t save');
    await page.unroute('**/*');
    await dialog.getByRole('button', { name: 'Save layout' }).click();
    await expect(dialog).toBeHidden();
    await expect(customize).toBeFocused();
    await expect(page.locator('#sent')).toHaveCount(0);

    await page.reload();
    await expect(page.locator('#waiting')).toBeVisible();
    await expect(page.locator('#sent')).toHaveCount(0);
    await customize.click();
    expect(await names('Sections')).toEqual(['waiting', 'replies', 'suggestions', 'conversation', 'found']);
    // Escape leaves everything as saved; the default order comes back only once it is saved.
    await dialog.getByRole('button', { name: 'Reset to default' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#sent')).toHaveCount(0);
  } finally {
    await page.goto(`${server()}/`);
    await customize.click();
    await dialog.getByRole('button', { name: 'Reset to default' }).click();
    await dialog.getByRole('button', { name: 'Save layout' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#sent')).toBeVisible();
    await forget([job]);
  }
});

test('a drag let go outside the Customize dialog keeps the dialog and the new order', async ({ page }) => {
  const job = `home-drag-${Date.now().toString(36)}`;
  await push(appliedJob(job, 'Dragco', Date.now() - 2 * DAY));
  const dialog = page.getByRole('dialog', { name: 'Customize Home' });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${server()}/`);
    await page.getByRole('button', { name: 'Customize' }).click();
    const grip = (await dialog.getByRole('button', { name: 'Move Waiting to hear' }).boundingBox())!;
    const box = (await dialog.boundingBox())!;
    await page.mouse.move(grip.x + 10, grip.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x - 60, box.y + 40, { steps: 8 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('li').first()).toHaveAttribute('data-section', 'waiting');
    // A click that starts on the backdrop still closes it.
    await page.mouse.click(box.x - 60, box.y + 40);
    await expect(dialog).toBeHidden();
  } finally {
    await forget([job]);
  }
});
