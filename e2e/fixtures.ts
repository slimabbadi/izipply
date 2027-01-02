import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { expect, test as base } from './test';
import type { BrowserContext, Page } from '@playwright/test';

const extensionPath = new URL('../dist/chrome-mv3', import.meta.url).pathname;

interface Fixtures {
  /** A browser profile with izipply loaded, reset between tests so every test starts with no jobs and sync off. */
  context: BrowserContext;
  extensionId: string;
  server: string;
  token: string;
}

interface WorkerFixtures {
  _extensionContext: BrowserContext;
  _extensionId: string;
}

/**
 * Turns sync off the way the owner does. A run still in flight writes its state back after storage is cleared, and
 * the next test then starts connected; the extension's own pause waits for that write and makes the run stop.
 */
async function stopSync(anchor: Page, context: BrowserContext, extensionId: string) {
  const worker = context.serviceWorkers().find((w) => new URL(w.url()).host === extensionId)
    ?? await context.waitForEvent('serviceworker');
  const connected = await worker.evaluate(async () => {
    const { syncState } = (await chrome.storage.local.get('syncState')) as { syncState?: { token?: string } };
    return Boolean(syncState?.token);
  });
  if (!connected) return;
  await anchor.goto(`chrome-extension://${extensionId}/dashboard.html`);
  const reply: { ok?: boolean; error?: string } | undefined = await anchor.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-pause' }));
  // Going on with sync still on would fail some later test instead of this reset.
  if (reply?.ok !== true) throw new Error(`Could not turn sync off between tests: ${reply?.error ?? 'no reply'}`);
}

async function resetExtensionContext(context: BrowserContext, extensionId: string) {
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.setOffline(false);
  await context.clearCookies();
  await context.clearPermissions();

  const pages = context.pages();
  const anchor = pages[0] ?? await context.newPage();
  await stopSync(anchor, context, extensionId);
  for (const page of pages.slice(1)) {
    if (!page.isClosed()) await page.close();
  }
  if (!anchor.isClosed() && anchor.url() !== 'about:blank') {
    await anchor.goto('about:blank');
  }
  // The dashboard keeps Board or List here, so a test that picks List would change the next one in this worker.
  const devtools = await context.newCDPSession(anchor);
  await devtools.send('Storage.clearDataForOrigin', { origin: `chrome-extension://${extensionId}`, storageTypes: 'local_storage' });
  await devtools.detach();

  const worker = context.serviceWorkers().find((w) => new URL(w.url()).host === extensionId)
    ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(async () => {
    await chrome.alarms.clearAll();
    await chrome.storage.local.clear();
    if (chrome.storage.session) await chrome.storage.session.clear();
    // The owner agreed on the welcome page. consent.spec.ts covers an install that hasn't asked yet.
    await chrome.storage.local.set({ consent: true });
    // The toolbar click behavior is browser state, not extension storage, so reset it explicitly.
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    }
  });
}

/** A browser with izipply loaded into this profile folder; an empty folder is a new install. */
export function launchExtension(profile: string): Promise<BrowserContext> {
  // Playwright's own Chromium (`pnpm exec playwright install chromium`), or the one in E2E_CHROMIUM.
  // Branded Chrome 137+ ignores --load-extension, so it is not an option.
  const executablePath = process.env.E2E_CHROMIUM || undefined;
  return chromium.launchPersistentContext(profile, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: true,
    viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, '--headless=new'],
  });
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  server: async ({}, use) => use(process.env.E2E_SERVER!),
  token: async ({}, use) => use(process.env.E2E_TOKEN!),

  _extensionContext: [async ({}, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'jobfill-e2e-'));
    const context = await launchExtension(profile);
    try {
      await use(context);
    } finally {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
    }
  }, { scope: 'worker' }],

  _extensionId: [async ({ _extensionContext }, use) => {
    const worker = _extensionContext.serviceWorkers()[0] ?? (await _extensionContext.waitForEvent('serviceworker'));
    // A new install marks the owner's answer as open. Wait for that, or it lands after the reset has set it.
    await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get('consent')).consent)).toBe(false);
    await use(new URL(worker.url()).host);
  }, { scope: 'worker' }],

  context: async ({ _extensionContext, _extensionId }, use) => {
    await resetExtensionContext(_extensionContext, _extensionId);
    try {
      await use(_extensionContext);
    } finally {
      await resetExtensionContext(_extensionContext, _extensionId);
    }
  },

  extensionId: async ({ _extensionId }, use) => {
    await use(_extensionId);
  },
});

export { expect };

/** From the dashboard, connects to the server and waits for the first sync to finish. */
export async function turnOnSync(page: Page, server: string, token: string) {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Server URL').fill(server);
  await page.getByLabel('Device token').fill(token);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connection works.')).toBeVisible();
  await page.getByRole('button', { name: 'Turn on sync' }).click();
  await expect(page.getByText(/Last synced/)).toBeVisible();
}

/** The dashboard's Jobs page: the full local board, or with sync on and the server answering, the compact list. */
export async function openJobs(page: Page) {
  await page.getByRole('link', { name: /^Jobs(?:\s+\d+)?$/ }).click();
}

/**
 * Takes the browser offline and makes one attempt, so the dashboard shows the full local board again while it can't
 * reach the server. Changes made now wait in the queue. The network is cut rather than the stored address changed:
 * a sync still finishing would write its own copy of that address back.
 */
export async function loseServer(page: Page) {
  await page.context().setOffline(true);
  // A sync still finishing for the last change answers busy, so keep asking until a run fails on the network.
  await expect.poll(async () => {
    const result = await page.evaluate(async () => {
      await chrome.runtime.sendMessage({ type: 'sync-now' });
      const { syncState } = (await chrome.storage.local.get('syncState')) as { syncState?: { error?: string } };
      return Boolean(syncState?.error);
    });
    return result;
  }).toBe(true);
  await expect(page.getByText('Couldn’t reach your server, so this is the copy saved in this browser.')).toBeVisible();
}

/** Goes back online, forgets the failed attempts and syncs, so what waited in the queue is sent. */
export async function regainServer(page: Page) {
  // Until its next attempt is due, Sync now answers waiting: no run is in flight that could overwrite this edit.
  await expect.poll(() => page.evaluate(async () => {
    const reply: { waiting?: boolean } = await chrome.runtime.sendMessage({ type: 'sync-now' });
    return Boolean(reply.waiting);
  })).toBe(true);
  await page.evaluate(async () => {
    const { syncState } = (await chrome.storage.local.get('syncState')) as { syncState: object };
    await chrome.storage.local.set({ syncState: { ...syncState, error: undefined, failures: undefined, retryAt: undefined } });
  });
  await page.context().setOffline(false);
  await page.reload();
  await expect(page.getByText('Couldn’t reach your server')).toBeHidden();
}

/** One change on the sync feed, with only the fields the tests read. */
export interface FeedChange {
  kind: string;
  id?: string;
  job?: {
    id: string; company: string; title: string; status: string; postingText?: string; requirements?: string[];
    history?: { status: string; at: number }[];
  };
}

/** Every change the server holds, following the feed's pages the way the extension does.
 *  The feed pages at 100 changes, and one run seeds more than that, so a single page is not the server's state. */
export async function pullAllChanges(server: string, token: string): Promise<FeedChange[]> {
  const changes: FeedChange[] = [];
  let cursor = 0;
  for (;;) {
    const response = await fetch(`${server}/api/sync?cursor=${cursor}`, { headers: { authorization: `Bearer ${token}` } });
    const page = await response.json() as { changes: FeedChange[]; cursor: number; more: boolean };
    changes.push(...page.changes);
    if (!page.more) return changes;
    if (page.cursor <= cursor) throw new Error('The sync feed did not advance between pages.');
    cursor = page.cursor;
  }
}
