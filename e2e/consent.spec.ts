/// <reference types="chrome" />
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { expect, launchExtension, test as base } from './fixtures';

// The shared fixtures start with the owner's agreement given, so an install that hasn't asked yet gets its own profile.
const test = base.extend<{ fresh: BrowserContext }>({
  fresh: async ({}, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'jobfill-consent-'));
    const context = await launchExtension(profile);
    try {
      await use(context);
    } finally {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
    }
  },
});

const origin = 'https://apply.jobfill.test';
const form = `<!doctype html><html lang="en"><body>
<form onsubmit="event.preventDefault()">
  <label for="first">First name</label><input id="first" autocomplete="given-name">
  <label for="last">Last name</label><input id="last" autocomplete="family-name">
  <label for="email">Email address</label><input id="email" type="email" autocomplete="email">
  <label for="phone">Phone</label><input id="phone" type="tel" autocomplete="tel">
  <label for="resume">Resume/CV</label><input id="resume" type="file">
  <button type="submit">Submit application</button>
</form></body></html>`;

async function worker(context: BrowserContext) {
  return context.serviceWorkers()[0] ?? context.waitForEvent('serviceworker');
}

async function openForm(context: BrowserContext) {
  const page = await context.newPage();
  await page.route(`${origin}/**`, (route) => route.fulfill({ contentType: 'text/html', body: form }));
  await page.goto(`${origin}/application`);
  return page;
}

test('a new install reads, fills and records nothing until the owner agrees, then starts on the open page', async ({ fresh }) => {
  const background = await worker(fresh);
  const id = new URL(background.url()).host;
  const stored = () => background.evaluate(() => chrome.storage.local.get(null));
  /** What the page's own script answers, or that nothing is listening there. */
  const ask = (type: string) => background.evaluate(async ({ type, origin }) => {
    const [tab] = await chrome.tabs.query({ url: `${origin}/*` });
    return chrome.tabs.sendMessage(tab!.id!, { type }).catch((error: Error) => error.message);
  }, { type, origin });
  await expect.poll(() => fresh.pages().map((page) => page.url())).toContain(`chrome-extension://${id}/dashboard.html#welcome`);
  await expect.poll(stored).toEqual({ consent: false });

  const page = await openForm(fresh);
  await page.getByLabel('First name').fill('Ada');
  await page.getByRole('button', { name: 'Submit application' }).click();
  for (const type of ['page-info', 'fill', 'mark-applied', 'save-job']) expect(await ask(type)).toContain('Receiving end does not exist');
  expect(await stored()).toEqual({ consent: false });

  for (const surface of ['popup', 'sidepanel']) {
    const view = await fresh.newPage();
    await view.goto(`chrome-extension://${id}/${surface}.html`);
    await expect(view.getByRole('heading', { level: 1 })).toHaveText('izipply hasn’t started yet');
    const opened = fresh.waitForEvent('page');
    await view.getByRole('button', { name: 'Open welcome page' }).click();
    const welcome = await opened;
    await expect(welcome.getByRole('heading', { name: 'What izipply reads and saves' })).toBeVisible();
    await welcome.close();
    if (!view.isClosed()) await view.close();
  }

  const dashboard = await fresh.newPage();
  await dashboard.goto(`chrome-extension://${id}/dashboard.html#settings`);
  await expect(dashboard.getByRole('heading', { level: 1 })).toHaveText('Welcome to izipply');
  await dashboard.getByRole('button', { name: 'Agree and use locally' }).click();
  await expect(dashboard.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();

  // The form opened before the agreement, and was not reloaded.
  await expect.poll(() => ask('page-info')).toMatchObject({ hasForm: true });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect.poll(async () => (await stored()).applications).toHaveLength(1);
});

test('an install from before izipply asked keeps working after an update, without a prompt', async ({ fresh }) => {
  const background = await worker(fresh);
  const id = new URL(background.url()).host;
  await expect.poll(() => background.evaluate(() => chrome.storage.local.get(null))).toEqual({ consent: false });
  await background.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ profile: { firstName: 'Ada' } });
  });

  // The reload icon on the extensions page, which is how a downloaded copy is updated.
  const extensions = await fresh.newPage();
  await extensions.goto('chrome://extensions');
  await extensions.evaluate(async (extension) => {
    const api = (chrome as unknown as { developerPrivate: {
      updateProfileConfiguration: (update: { inDeveloperMode: boolean }) => Promise<void>;
      reload: (id: string) => Promise<void>;
    } }).developerPrivate;
    await api.updateProfileConfiguration({ inDeveloperMode: true });
    await api.reload(extension);
  }, id);

  // The background settles it alone, with none of izipply's own pages open.
  await expect.poll(() => fresh.serviceWorkers().at(-1)?.evaluate(() => chrome.storage.local.get('consent'))).toEqual({ consent: true });

  const page = await openForm(fresh);
  const dashboard = await fresh.newPage();
  await dashboard.goto(`chrome-extension://${id}/dashboard.html`);
  await expect(dashboard.getByRole('heading', { level: 1 })).toHaveText('Jobs');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect.poll(() => dashboard.evaluate(async () => (await chrome.storage.local.get('applications')).applications)).toHaveLength(1);
  // The reload closed the welcome page this test's own install had opened, and no other came.
  expect(fresh.pages().filter((open) => open.url().endsWith('#welcome'))).toHaveLength(0);
});
