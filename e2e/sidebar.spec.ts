import { expect, test } from '@playwright/test';

const server = () => process.env.E2E_SERVER!;

test('the sidebar bottom orders Trash, the extension row and the account row, and Trash is current on its page', async ({ page }) => {
  await page.goto(`${server()}/`);
  const sidebar = page.locator('.shell .sidebar');
  const bottom = sidebar.locator('.sidebar-bottom');
  await expect(bottom.locator(':scope > *')).toHaveCount(3);
  const order = await bottom.locator(':scope > *').evaluateAll((elements) => elements.map((element) => element.className));
  expect(order).toEqual(['sidebar-trash', 'ext-conn ext-conn-side', 'account']);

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

test('at 390px the tab bar stays as it was, the avatar sits in the brand bar, and the menu contains Trash', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server()}/`);
  const sidebar = page.locator('.shell .sidebar');

  await expect(sidebar.locator('nav a')).toHaveText(['Today', 'Jobs', 'Calendar', 'Add job', 'Analytics', 'Settings']);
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
