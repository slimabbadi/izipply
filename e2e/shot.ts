import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, test as plainTest, type Page, type Worker } from '@playwright/test';
import type { Shot } from '../scripts/shot.mjs';
import { launchExtension } from './fixtures';
import { shotRequest } from './shot-request';
import { test as appTest } from './test';

const request = shotRequest();
// Only a web app path needs the database and server that the shared e2e test starts.
const test = request.kind === 'app' ? appTest : plainTest;

async function setTheme(worker: Worker | undefined) {
  if (!request.theme) return;
  if (request.kind === 'app') {
    const response = await fetch(`${process.env.E2E_SERVER!}/api/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'accent', accent: request.theme, updatedAt: Date.now() }),
    });
    if (!response.ok) throw new Error(`Setting the theme failed: ${response.status}`);
  }
  await worker?.evaluate((accent) => chrome.storage.local.set({ accent }), request.theme);
}

/** How far the page scrolls sideways, and the outermost elements that reach past its right edge. */
const sidewaysOverflow = (page: Page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  const pixels = document.documentElement.scrollWidth - width;
  if (pixels <= 0) return { pixels: 0, elements: [] };
  const clipped = (element: Element) => {
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible') return true;
    }
    return false;
  };
  const wide = [...document.body.querySelectorAll('*')].filter((element) => element.getBoundingClientRect().right > width + 1 && !clipped(element));
  const name = (element: Element) => [element.tagName.toLowerCase(), element.id && `#${element.id}`, ...[...element.classList].slice(0, 2).map((item) => `.${item}`)].join('');
  // The deepest ones: their parents only reach that far because of them.
  return { pixels, elements: [...new Set(wide.filter((element) => !wide.some((other) => other !== element && element.contains(other))).map(name))].slice(0, 3) };
});

test('shot', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'izipply-shot-'));
  const executablePath = process.env.E2E_CHROMIUM || undefined;
  const context = request.extension ? await launchExtension(profile) : await chromium.launchPersistentContext(profile, executablePath ? { executablePath } : { channel: 'chromium' });
  try {
    let origin = request.kind === 'app' ? process.env.E2E_SERVER! : '';
    const worker = request.extension ? context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker') : undefined;
    if (worker) {
      // A new install asks for consent first, and every page would show that instead.
      await plainTest.expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get('consent')).consent)).toBe(false);
      await worker.evaluate(() => chrome.storage.local.set({ consent: true }));
      if (request.kind === 'extension') origin = `chrome-extension://${new URL(worker.url()).host}/`;
    }
    await setTheme(worker);

    const shots: Shot[] = [];
    for (const { width, path } of request.shots) {
      const page = await context.newPage();
      const errors = new Set<string>();
      page.on('console', (message) => { if (message.type() === 'error') errors.add(message.text()); });
      page.on('pageerror', (error) => errors.add(`Uncaught ${error.message}`));
      page.on('response', (response) => { if (response.status() >= 400) errors.add(`${response.status()} ${response.url()}`); });
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: width < 600 ? 844 : 800 });
      const response = await page.goto(origin + request.page);
      if (request.kind === 'app') await page.waitForSelector('html[data-hydrated="true"]', { state: 'attached' });
      await page.waitForFunction(() => document.fonts.status === 'loaded' && !document.querySelector('[aria-busy="true"]'));
      await page.screenshot({ path, fullPage: request.full, animations: 'disabled' });
      shots.push({ width, path, status: response?.status() ?? 0, overflow: await sidewaysOverflow(page), errors: [...errors] });
      await page.close();
    }
    writeFileSync(request.result, JSON.stringify(shots));
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
