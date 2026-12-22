import { beforeEach, expect, it, vi } from 'vitest';

// The real gate in front of the three page scripts. The filler and highlighter behind it are mocked: here they only
// have to start or not. Their own tests start them directly.
const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  listeners: new Set<(changes: Record<string, unknown>, area: string) => void>(),
  filler: vi.fn(),
  highlighter: vi.fn(),
  failRead: false,
}));
vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (config: unknown) => config }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | string[]) => {
          if (h.failRead) throw new Error('storage blocked');
          return Object.fromEntries((Array.isArray(key) ? key : [key]).filter((k) => h.storage.has(k)).map((k) => [k, h.storage.get(k)]));
        },
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) h.storage.set(key, value);
          for (const listener of [...h.listeners]) listener(items, 'local');
        },
      },
      onChanged: { addListener: (fn: never) => h.listeners.add(fn), removeListener: (fn: never) => h.listeners.delete(fn) },
    },
  },
}));
vi.mock('../src/content/filler', () => ({ startFiller: h.filler }));
vi.mock('../src/lib/tools', () => ({
  TOOLS: { linkedinHighlighter: {} },
  watchToolEnabled: (...args: unknown[]) => { h.highlighter(...args); return () => {}; },
}));

import { browser } from 'wxt/browser';
import { giveConsent, hasConsent, settleConsent } from '../src/lib/consent';
import content from '../src/entrypoints/content';
import linkedin from '../src/entrypoints/linkedin.content';
import workday from '../src/entrypoints/workday.content';

const ctx = { onInvalidated: () => {} } as never;
const scripts = [
  ['form filler', content, h.filler], ['Workday filler', workday, h.filler], ['LinkedIn highlighter', linkedin, h.highlighter],
] as const;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  h.storage.clear();
  h.listeners.clear();
  h.failRead = false;
  vi.clearAllMocks();
});

it.each(scripts)('the %s waits for the agreement, then starts once without a reload', async (_name, script, started) => {
  await settleConsent('install');
  void script.main(ctx);
  await settle();
  expect(started).not.toHaveBeenCalled();
  // What a restored backup or a synced job writes is not an agreement.
  await browser.storage.local.set({ settings: { enabled: true }, applications: [{ id: 'a' }], profile: { firstName: 'Ada' } });
  await settle();
  expect(started).not.toHaveBeenCalled();

  await Promise.all([giveConsent(), giveConsent()]);
  await settle();
  await browser.storage.local.set({ settings: { enabled: false } });
  await settle();
  expect(started).toHaveBeenCalledOnce();
  expect(h.listeners.size).toBe(0);
});

it.each(scripts)('the %s starts by itself when the owner agreed before', async (_name, script, started) => {
  await giveConsent();
  void script.main(ctx);
  await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
});

it('stays off when the answer can’t be read or isn’t a plain yes', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const value of ['true', 1, {}, null, false]) {
    h.storage.set('consent', value);
    expect(await hasConsent()).toBe(false);
  }
  h.failRead = true;
  void content.main(ctx);
  await settle();
  expect(h.filler).not.toHaveBeenCalled();
  logged.mockRestore();
});

it('keeps an install from before izipply asked working, whether it is updated or its files are replaced', async () => {
  await settleConsent('update');
  expect(await hasConsent()).toBe(true);

  // Replaced files and a browser restart: Chrome reports only the start.
  h.storage.clear();
  h.storage.set('profile', { firstName: 'Ada' });
  await settleConsent('startup');
  expect(await hasConsent()).toBe(true);
});

it('never turns a new install’s open question into a yes', async () => {
  await settleConsent('install');
  h.storage.set('profile', { firstName: 'Ada' });
  for (const event of ['update', 'startup', 'chrome_update', 'install']) await settleConsent(event);
  expect(await hasConsent()).toBe(false);

  // With no answer and nothing stored, a start is no sign of an earlier install.
  h.storage.clear();
  await settleConsent('startup');
  expect(await hasConsent()).toBe(false);

  await giveConsent();
  for (const event of ['install', 'update', 'startup']) await settleConsent(event);
  expect(await hasConsent()).toBe(true);
});
