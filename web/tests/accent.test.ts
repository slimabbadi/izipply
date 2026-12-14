// @vitest-environment node
// The accent colour across both halves: the extension's own sync client against the real sync route and database, and
// what the web document renders. No other test runs the two ends together: tests/sync.test.ts fakes the server and
// sync-api.test.ts hand-writes the requests.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { ACCENT_BOOT_SCRIPT } from '@shared/accent';
import { configureSync, kickSync, saveLocalAccent } from '@shared/sync-client';
import { GET, POST } from '@/app/api/sync/route';
import { RootDocument } from '@/app/root-document';
import { readAccent } from '@/lib/accent-store';
import { saveAccentAction } from '@/lib/actions';
import { createDeviceToken } from '@/lib/device-tokens';
import * as schema from '@/lib/db/schema';

const { getDb, extension } = vi.hoisted(() => ({ getDb: vi.fn(), extension: new Map<string, unknown>() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer: async () => 'owner', requireOwner: vi.fn(), getAuth: vi.fn() }));
vi.mock('@/lib/live', () => ({ CHANNEL: { sync: 'sync', changed: 'changed' }, notify: vi.fn(async () => undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: {
      get: async (keys: string | string[]) => Object.fromEntries([keys].flat().map((key) => [key, structuredClone(extension.get(key))])),
      set: async (items: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(items)) extension.set(key, structuredClone(value));
      },
    } },
    alarms: { create: vi.fn() },
  },
}));

const memory = new PGlite();
const db = drizzle(memory, { schema });
beforeAll(async () => {
  await migrate(db, { migrationsFolder: 'drizzle' });
  getDb.mockReturnValue(db);
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => {
    const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
    return init.method === 'POST' ? POST(request) : GET(request);
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await memory.close();
});

it('goes from the extension to the web app and back, over the real sync route', async () => {
  await configureSync('https://jobs.example.com', await createDeviceToken(db, 'Extension'));
  await kickSync();

  await saveLocalAccent('rose');
  await kickSync();
  expect(await readAccent(db)).toMatchObject({ value: 'rose' });

  // The web app's pick is later, so the extension takes it on its next run.
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await saveAccentAction('indigo')).toBe(true);
  await kickSync();
  const stored = (await readAccent(db))!;
  expect(stored.value).toBe('indigo');
  expect({ accent: extension.get('accent'), at: extension.get('accentAt') }).toEqual({ accent: 'indigo', at: stored.at });
});

const page = (accent: 'orchid' | null, ownerAccent = true) =>
  renderToStaticMarkup(createElement(RootDocument, { lang: 'en', ownerAccent, accent, children: 'page' }));

it('renders the owner’s choice on the server, and falls back to this browser’s copy only when there is none', () => {
  const chosen = page('orchid');
  expect(chosen).toContain('data-accent="orchid"');
  expect(chosen).not.toContain(ACCENT_BOOT_SCRIPT);

  const never = page(null);
  expect(never).toContain('data-accent="teal"');
  expect(never).toContain(ACCENT_BOOT_SCRIPT);
  expect(never.indexOf(ACCENT_BOOT_SCRIPT)).toBeLessThan(never.indexOf('<body'));

  // The public site takes neither, even when handed a colour.
  const site = page('orchid', false);
  expect(site).toContain('data-accent="teal"');
  expect(site).not.toContain(ACCENT_BOOT_SCRIPT);
});
