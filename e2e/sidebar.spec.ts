import { clearGmailAccount, setGmailAccount, tellPages } from './db';
import { expect, test } from './test';
import { seedJob } from './seed';

const server = () => process.env.E2E_SERVER!;

test('the sidebar bottom orders Trash, the extension row and the account row, and Trash is current on its page', async ({ page }) => {
  await page.goto(`${server()}/`);
  const sidebar = page.locator('.shell .sidebar');
  const bottom = sidebar.locator('.sidebar-bottom');
  await expect(bottom.locator(':scope > *')).toHaveCount(5);
  const order = await bottom.locator(':scope > *').evaluateAll((elements) => elements.map((element) => element.className));
  expect(order).toEqual(['sidebar-trash', 'sidebar-tool', 'sidebar-tool sidebar-update', 'ext-conn ext-conn-side', 'account']);

  const trash = bottom.locator('.sidebar-trash');
  await expect(trash).toBeVisible();
  await expect(trash).toHaveAttribute('href', '/trash');
  await expect(trash).not.toHaveAttribute('aria-current', 'page');
  await expect(trash.locator('.icon')).toHaveCount(1);
  await expect(trash.locator('.badge')).toHaveCount(0);
  await expect(sidebar.locator('nav[aria-label="Main"] a', { hasText: 'Trash' })).toHaveCount(0);
  await expect(bottom.locator('.ext-conn')).toContainText('Browser extension');

  const account = page.getByRole('button', { name: 'Account: Signed in' });
  await expect(account).toBeVisible();
  await expect(account).toContainText('Signed in');
  await expect(account.locator('img')).toHaveCount(0);

  await trash.click();
  await expect(page).toHaveURL(`${server()}/trash`);
  await expect(trash).toHaveAttribute('aria-current', 'page');
});

test('the account menu works from the keyboard, closes on Escape, outside click and navigation', async ({ page }) => {
  await page.goto(`${server()}/`);
  const trigger = page.getByRole('button', { name: 'Account: Signed in' });
  const menu = page.getByRole('menu');

  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(trigger).toHaveAttribute('aria-controls', await menu.getAttribute('id') as string);
  await expect(page.getByRole('menuitem')).toHaveText(['Settings', 'Sign out']);
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(menu).toBeVisible();
  // Plain text: a fixed point can land on a job link, and that navigation closes the next menu.
  await page.getByRole('heading', { level: 1 }).click();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page).toHaveURL(`${server()}/settings`);
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('every page shares one title top edge and one shell column grid', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const headPages: [string, string | null][] = [
    ['/', 'Home'],
    ['/board', 'Jobs'],
    ['/calendar', null],
    ['/analytics', 'Analytics'],
    ['/analytics/efforts', 'Proof of efforts'],
    ['/settings', 'Settings'],
  ];
  const tops: number[] = [];
  for (const [path, name] of headPages) {
    await page.goto(`${server()}${path}`);
    const heading = name
      ? page.getByRole('heading', { level: 1, name })
      : page.getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible();
    const box = (await heading.boundingBox())!;
    tops.push(Math.round(box.y * 10) / 10);
  }
  expect(new Set(tops).size, `the page title top edges: ${tops.join(', ')}`).toBe(1);

  for (const path of ['/jobs/new', '/trash', `/jobs/${seedJob.id}`]) {
    await page.goto(`${server()}${path}`);
    const edges = await page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Missing ${selector}`);
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          left: rect.left,
          right: rect.right,
          insetLeft: rect.left + parseFloat(style.paddingLeft),
          insetRight: rect.right - parseFloat(style.paddingRight),
        };
      };
      return { topbar: box('.topbar'), content: box('.content'), crumbs: box('.crumbs') };
    });
    expect(edges.topbar.left, `${path} topbar left`).toBeCloseTo(edges.content.left, 1);
    expect(edges.topbar.right, `${path} topbar right`).toBeCloseTo(edges.content.right, 1);
    expect(edges.crumbs.left, `${path} breadcrumb left`).toBeCloseTo(edges.content.insetLeft, 1);
  }
  expect((await page.locator('.sidebar .wordmark').boundingBox())!.height).toBeGreaterThan(0);
});

test('at 390px the tab bar stays as it was, the avatar sits in the brand bar, and the menu contains Trash', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server()}/`);
  const sidebar = page.locator('.shell .sidebar');

  await expect(sidebar.locator('nav a')).toHaveText(['Home', 'Jobs', 'Calendar', 'Add job', 'Analytics', 'Settings']);
  await expect(sidebar.locator('.sidebar-trash')).toBeHidden();
  await expect(sidebar.locator('.ext-conn')).toBeHidden();

  const trigger = page.getByRole('button', { name: 'Account: Signed in' });
  await expect(trigger).toBeVisible();
  await expect(trigger.locator('.who')).toBeHidden();
  const box = (await trigger.boundingBox())!;
  expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(390 - 16 - 44 - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 16 + 0.5);
  const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect((await overflow()).scroll).toBeLessThanOrEqual((await overflow()).width);

  await trigger.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(page.getByRole('menuitem')).toHaveText(['Settings', 'Trash', 'Sign out']);
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(390);
  expect(menuBox.y).toBeGreaterThanOrEqual(52);
  expect((await overflow()).scroll).toBeLessThanOrEqual((await overflow()).width);

  await page.getByRole('menuitem', { name: 'Trash' }).click();
  await expect(page).toHaveURL(`${server()}/trash`);
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect((await overflow()).scroll).toBeLessThanOrEqual((await overflow()).width);

  await trigger.click();
  await expect(page.getByRole('menuitem', { name: 'Trash' })).toHaveAttribute('aria-current', 'page');
  const after = (await menu.boundingBox())!;
  expect(after.x).toBeGreaterThanOrEqual(0);
  expect(after.x + after.width).toBeLessThanOrEqual(390);
});

/** What sits above the data on each page, and the first piece of data where its place doesn't depend on what is stored. */
const PLACEHOLDERS: [path: string, places: string[]][] = [
  ['/', ['.page-head', '.page-head + .content']],
  ['/analytics', ['.page-head', '.page-head + .content', '.stats', '.stats + *']],
  ['/calendar', ['.page-head', '.page-head + .content', '[class*="weekdays"]']],
  ['/settings', ['.page-head', '.settings-tabs', '.setting']],
  ['/board', ['.page-head', '.list-toolbar', '.stage-tabs', '.board', '.board .skeleton-card, .board .card']],
];

test('a loading placeholder holds the places the page then fills', async ({ browser }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const phone = viewport.width === 390;
    // Without JavaScript the streamed placeholder is never replaced, so it can be measured.
    const [still, live] = await Promise.all([false, true].map((javaScriptEnabled) =>
      browser.newContext({ viewport, hasTouch: phone, isMobile: phone, javaScriptEnabled })));
    try {
      const [placeholder, page] = [await still!.newPage(), await live!.newPage()];
      for (const [path, places] of PLACEHOLDERS) {
        await Promise.all([placeholder.goto(`${server()}${path}`), page.goto(`${server()}${path}`)]);
        await page.waitForSelector('html[data-hydrated="true"]', { state: 'attached' });
        // The shell's own placeholder comes first and the page's arrives hidden behind it; put that one in its place.
        await placeholder.evaluate(() => {
          const inner = document.querySelector('[hidden] .loading-content');
          const outer = [...document.querySelectorAll('.loading-content')].find((element) => !element.closest('[hidden]'));
          if (!outer) throw new Error('No loading placeholder was streamed');
          if (!inner) return;
          const arrived = inner.closest('[hidden]')!;
          outer.previousElementSibling?.remove();
          outer.replaceWith(...arrived.childNodes);
        });
        const tops = (on: typeof page) => on.evaluate((selectors) => selectors.map((selector) => {
          const shown = [...document.querySelectorAll(selector)].find((element) => element.getClientRects().length > 0);
          return shown ? shown.getBoundingClientRect().top : null;
        }), places);
        const [held, filled] = [await tops(placeholder), await tops(page)];
        expect(filled.some((top) => top !== null), `${path} has something to compare`).toBe(true);
        for (const [i, place] of places.entries()) {
          const where = `${place} on ${path} at ${viewport.width}px: placeholder ${held[i]}, page ${filled[i]}`;
          if (held[i] === null || filled[i] === null) expect(held[i], where).toBe(filled[i]);
          else expect(Math.abs(held[i]! - filled[i]!), where).toBeLessThanOrEqual(1);
        }
      }
    } finally {
      await Promise.all([still!.close(), live!.close()]);
    }
  }
});

test('the sidebar folds to icons, stays folded after a reload, and gives its width to the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server()}/board`);
  const sidebar = page.locator('.shell .sidebar');
  const main = page.locator('main');
  const wide = (await main.boundingBox())!.width;
  await page.getByRole('button', { name: 'Sidebar labels' }).click();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(64);
  expect((await main.boundingBox())!.width).toBe(wide + 184);

  await page.reload({ waitUntil: 'commit' });
  await expect(sidebar).toHaveAttribute('data-rail', 'true');
  // Links keep their names without their labels, and the account menu opens over the page.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(`${server()}/calendar`);
  await page.getByRole('button', { name: 'Account: Signed in' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page).toHaveURL(`${server()}/settings`);

  await page.keyboard.press('Control+b');
  await expect(sidebar).not.toHaveAttribute('data-rail');
  // A phone never folds, whatever this browser remembers.
  await page.keyboard.press('Control+b');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  expect((await sidebar.boundingBox())!.width).toBe(390);
  await expect(sidebar.locator('nav a span', { hasText: 'Calendar' })).toBeVisible();
});

test('an email check asked for from any page ends when the worker has recorded it', async ({ page }) => {
  const now = Date.now();
  await setGmailAccount({ lastRunAt: now - 60_000, lastSuccessAt: now - 60_000 });
  try {
    await page.goto(`${server()}/calendar`);
    const tool = page.locator('.sidebar-tool').first();
    await expect(tool).toContainText('Check email');
    await page.keyboard.press('Alt+m');
    await expect(tool).toHaveText('Checking email');
    await expect(page.locator('.toast')).toHaveCount(0);
    // What the worker does at the end of a check.
    await setGmailAccount({ lastRunAt: now, lastSuccessAt: now });
    await tellPages();
    await expect(page.locator('.toast')).toContainText('Email checked.');
    await expect(tool).toContainText('Check email');
  } finally {
    await clearGmailAccount();
  }
});
