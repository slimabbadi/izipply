import { expect, test } from './test';
import type { Browser, Page } from '@playwright/test';
import { forget, ownerDay, seedJob, server } from './sync';

async function phone(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  const page = await context.newPage();
  return { context, page };
}

async function insets(page: Page, top: number, bottom: number) {
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom, left: 0, right: 0 } });
}

test('the app has a public manifest and icons, no service worker, and the landing site has none of it', async ({ page, request }) => {
  const landing = await page.goto(`${server()}/en`);
  expect(landing?.status()).toBe(200);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);

  // The manifest and every icon load without a session, as a browser installing the app requests them.
  const response = await request.get(`${server()}/manifest.webmanifest`);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'izipply',
    short_name: 'izipply',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0e0d12',
    theme_color: '#0d0c0f',
  });
  expect(manifest.icons).toHaveLength(3);
  for (const icon of manifest.icons) {
    const image = await request.get(`${server()}${icon.src}`);
    expect(image.status(), icon.src).toBe(200);
    expect(image.headers()['content-type'], icon.src).toContain('image/png');
    const bytes = await image.body();
    expect(bytes.subarray(1, 4).toString(), icon.src).toBe('PNG');
    const [width, height] = icon.sizes.split('x').map(Number);
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }, icon.src).toEqual({ width, height });
  }

  await page.goto(`${server()}/`);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  // No service worker is registered and nothing is cached offline: the pages hold private data.
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});

test('Settings → System explains how to install on Android and iPhone and offers Install when the browser can', async ({ page }) => {
  await page.goto(`${server()}/settings?tab=system`);
  const heading = page.getByRole('heading', { name: 'Install on your phone' });
  await expect(heading).toBeVisible();
  const section = page.getByRole('region', { name: 'Install on your phone', exact: true });
  await expect(section).toContainText('Android:');
  await expect(section).toContainText('Install app');
  await expect(section).toContainText('iPhone:');
  await expect(section).toContainText('Add to Home Screen');
  await expect(section.getByRole('button', { name: 'Install' })).toHaveCount(0);

  const prevented = await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    (window as unknown as { prompted?: boolean }).prompted = false;
    Object.assign(event, {
      prompt: async () => { (window as unknown as { prompted?: boolean }).prompted = true; },
      userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  const install = section.getByRole('button', { name: 'Install' });
  await expect(install).toBeVisible();
  await install.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
  await expect(install).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(heading).toHaveCount(0);

  // Already running as the installed iPhone app.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  });
  await page.goto(`${server()}/settings?tab=system`);
  await expect(page.getByRole('heading', { name: 'Install on your phone' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
});

test('a phone in standalone respects the top and bottom insets on the shell, dialog, toast and bulk bar', async ({ browser }) => {
  const company = 'PWA Layout Co';
  const id = `pwa-layout-${crypto.randomUUID()}`;
  await seedJob(id, company, { title: 'Senior Softwareentwickler (m/w/d)' });
  const { context, page } = await phone(browser, 390, 844);
  try {
    await insets(page, 47, 34);
    await page.goto(`${server()}/board`);
    const height = 844;

    // The brand bar clears the status bar, and the fixed tab bar clears the home indicator.
    const sidebar = (await page.locator('.shell .sidebar').boundingBox())!;
    expect(sidebar.y).toBe(0);
    expect(sidebar.height).toBeCloseTo(52 + 47, 0);
    const wordmark = (await page.locator('.shell .sidebar .wordmark').boundingBox())!;
    expect(wordmark.y).toBeGreaterThanOrEqual(47);
    const tabs = page.locator('.shell .sidebar nav[aria-label="Main"]');
    const tabsBox = (await tabs.boundingBox())!;
    expect(tabsBox.y + tabsBox.height).toBeCloseTo(height, 0);
    for (const link of await tabs.locator('a').all()) {
      const box = (await link.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(height - 34 + 0.5);
    }
    const head = (await page.getByRole('heading', { name: 'Jobs' }).boundingBox())!;
    expect(head.y).toBeGreaterThanOrEqual(52 + 47);

    // The sidebar account row sits inside the brand bar and its menu opens below the cutout.
    const account = page.getByRole('button', { name: 'Account: Signed in' });
    const accountBox = (await account.boundingBox())!;
    expect(accountBox.y).toBeGreaterThanOrEqual(47);
    expect(accountBox.y + accountBox.height).toBeLessThanOrEqual(47 + 52 + 0.5);
    await account.click();
    const menu = (await page.getByRole('menu').boundingBox())!;
    expect(menu.y).toBeGreaterThanOrEqual(52 + 47);
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');

    // The toast area sits above the tab bar, and above a bulk bar when one is up.
    const toastArea = page.locator('.toast-area');
    expect(await toastArea.evaluate((element) => getComputedStyle(element).bottom)).toBe(`${88 + 34}px`);

    await page.getByLabel(`Select ${company}`).check();
    const bar = (await page.locator('.bulk-bar').boundingBox())!;
    expect(bar.y + bar.height).toBeLessThanOrEqual(height - (64 + 34) + 0.5);
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(390);
    expect(await toastArea.evaluate((element) => getComputedStyle(element).bottom)).toBe(`${160 + 34}px`);
    await page.getByRole('button', { name: /^Clear/ }).click();

    // A status change raises the toast above the home indicator too.
    await page.getByLabel(`Status of ${company}`).selectOption('interviewing');
    const toast = page.locator('.toast');
    await expect(toast).toContainText(`${company} moved to Interviewing.`);
    const toastBox = (await toast.boundingBox())!;
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(height - 34);

    // Dialogs keep clear of both cutouts.
    const day = ownerDay(1);
    await page.goto(`${server()}/calendar?date=${day}`);
    await page.getByRole('button', { name: /^Add an entry on / }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(47);
    expect(box.y + box.height).toBeLessThanOrEqual(height - 34);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await context.close();
    await forget([id]);
  }
});

test('every app page has a visible way back in standalone and fits 320px without sideways scrolling', async ({ browser }) => {
  const id = `pwa-back-${crypto.randomUUID()}`;
  await seedJob(id, 'Sächsische Maschinenbau & Elektrotechnik AG', {
    title: 'Senior Softwareentwickler (m/w/d) – Cloud-Plattform & Datenintegration',
    location: 'Frankfurt am Main',
  });
  const { context, page } = await phone(browser, 320, 568);
  try {
    await insets(page, 44, 24);
    const pages = ['/', '/board', '/calendar', '/analytics', '/settings?tab=system', '/trash', '/jobs/new', `/jobs/${id}`];
    for (const path of pages) {
      await page.goto(`${server()}${path}`);
      await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBe(0);
      // Top-level and subpages both keep the phone's tab bar as a visible way back.
      const tabs = page.locator('.shell .sidebar nav[aria-label="Main"]');
      await expect(tabs).toBeVisible();
      await expect(tabs.getByRole('link', { name: 'Home' })).toBeVisible();
    }

    // Subpages also name the page they came from in their breadcrumb.
    await page.goto(`${server()}/jobs/new`);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Jobs' })).toBeVisible();
    await page.goto(`${server()}/jobs/${id}`);
    const back = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Jobs' });
    await expect(back).toBeVisible();
    // The way back stays one readable label while the long current job truncates.
    const backBox = (await back.boundingBox())!;
    const lines = await back.evaluate((link) => {
      const range = document.createRange();
      range.selectNodeContents(link);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(320);
    await page.goto(`${server()}/trash`);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Settings' })).toBeVisible();

    // Settings System fits at 320px with both install steps.
    await page.goto(`${server()}/settings?tab=system`);
    await expect(page.getByRole('heading', { name: 'Install on your phone' })).toBeVisible();
    await expect(page.getByText('Add to Home Screen')).toBeVisible();
  } finally {
    await context.close();
    await forget([id]);
  }
});
