import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The extension's half of pairing: the exchange itself, and the background turning its answer into sync. The server's
// half is in web/tests/pairing.test.ts, and e2e/pairing.spec.ts runs the two together.
const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  storageError: undefined as Error | undefined,
  create: vi.fn(async () => undefined),
  installed: undefined as undefined | ((details: { reason: string }) => unknown),
  onMessage: undefined as undefined | ((msg: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown),
  fetch: vi.fn(),
}));
vi.mock('wxt/utils/define-background', () => ({ defineBackground: (main: () => void) => ({ main }) }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: structuredClone(h.storage.get(key)) }),
        set: async (items: Record<string, unknown>) => {
          if (h.storageError) throw h.storageError;
          for (const [key, value] of Object.entries(items)) h.storage.set(key, structuredClone(value));
        },
      },
    },
    tabs: { create: h.create, query: async () => [] },
    runtime: {
      getURL: (path: string) => `chrome-extension://abc${path}`,
      onInstalled: { addListener: (fn: typeof h.installed) => { h.installed = fn; } },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn: typeof h.onMessage) => { h.onMessage = fn; } },
    },
    alarms: { create: async () => {}, get: async () => undefined, onAlarm: { addListener: () => {} } },
    commands: { onCommand: { addListener: () => {} } },
  },
}));

const server = 'https://jobs.example.com';
const issued = 'P'.repeat(43);
const dashboard = { url: 'chrome-extension://abc/dashboard.html#welcome' };
// The same page is also the sender of the pairing request: only the dashboard may send it.

beforeEach(() => {
  h.storage.clear();
  h.storageError = undefined;
  h.create.mockClear();
  h.fetch.mockReset();
  vi.stubGlobal('fetch', h.fetch);
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown = {}) => Response.json(body, { status });

it('sends the code once, to the typed address, with nothing else of the browser', async () => {
  h.fetch.mockResolvedValue(answer(200, { token: issued }));
  const { exchangePairingCode } = await import('../src/lib/pairing-client');
  await expect(exchangePairingCode(` ${server}/ `, 'abcd-2345')).resolves.toEqual({ url: server, token: issued });
  expect(h.fetch).toHaveBeenCalledTimes(1);
  const [target, init] = h.fetch.mock.calls[0] as [URL, RequestInit];
  expect(String(target)).toBe(`${server}/api/pair`);
  expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store' });
  expect(JSON.parse(String(init.body))).toEqual({ code: 'ABCD2345' });
  expect(Object.keys(init.headers as object)).toEqual(['Content-Type']);
});

it('stops a malformed address or code before anything leaves the browser', async () => {
  const { exchangePairingCode } = await import('../src/lib/pairing-client');
  await expect(exchangePairingCode('http://jobs.example.com', 'ABCD-2345')).rejects.toThrow('HTTPS address');
  await expect(exchangePairingCode(`${server}/path`, 'ABCD-2345')).rejects.toThrow('HTTPS address');
  for (const code of ['', 'ABCD', 'ABCD-OOOO', 'ABCD-23456']) {
    await expect(exchangePairingCode(server, code)).rejects.toThrow('8-character code');
  }
  expect(h.fetch).not.toHaveBeenCalled();
});

it.each([
  [401, /code didn’t work/],
  [429, /Too many tries/],
  [404, /can’t pair with a code yet.*paste a device token/],
  [405, /can’t pair with a code yet/],
  [503, /isn’t responding/],
  [500, /latest izipply version/],
])('says what to do when the server answers %i', async (status, message) => {
  h.fetch.mockResolvedValue(answer(status));
  const { exchangePairingCode } = await import('../src/lib/pairing-client');
  await expect(exchangePairingCode(server, 'ABCD-2345')).rejects.toThrow(message);
});

it('refuses an answer that is not a token, and a server that cannot be reached', async () => {
  const { exchangePairingCode } = await import('../src/lib/pairing-client');
  for (const body of [{}, { token: 'short' }, { token: 7 }, 'text']) {
    h.fetch.mockResolvedValueOnce(answer(200, body));
    await expect(exchangePairingCode(server, 'ABCD-2345')).rejects.toThrow('isn’t an izipply token');
  }
  h.fetch.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
  await expect(exchangePairingCode(server, 'ABCD-2345')).rejects.toThrow('isn’t an izipply token');
  h.fetch.mockRejectedValueOnce(new TypeError('offline'));
  await expect(exchangePairingCode(server, 'ABCD-2345')).rejects.toThrow('Couldn’t reach the server');
});

async function startBackground() {
  const background = (await import('../src/entrypoints/background')).default as unknown as { main: () => void };
  background.main();
}

it('turns sync on with the token the code was traded for, and keeps no code', async () => {
  h.fetch.mockResolvedValue(answer(200, { token: issued }));
  await startBackground();
  const reply = await new Promise((resolve) => {
    h.onMessage?.({ type: 'sync-pair', url: server, code: 'abcd 2345' }, dashboard, resolve);
  });
  expect(reply).toEqual({ ok: true });
  expect(h.storage.get('syncState')).toMatchObject({ url: server, token: issued });
  // The random sync generation is left out: its hex digits can contain 2345 by chance.
  const { generation: _generation, ...state } = h.storage.get('syncState') as Record<string, unknown>;
  const rest = [...h.storage].filter(([key]) => key !== 'syncState');
  expect(JSON.stringify([state, ...rest])).not.toMatch(/abcd|2345/i);
});

it('answers a refused code with the reason and leaves sync as it was', async () => {
  h.fetch.mockResolvedValue(answer(401));
  await startBackground();
  const reply = await new Promise((resolve) => {
    h.onMessage?.({ type: 'sync-pair', url: server, code: 'ABCD-2345' }, dashboard, resolve);
  });
  expect(reply).toMatchObject({ ok: false, error: expect.stringContaining('code didn’t work') });
  expect(h.storage.get('syncState')).toBeUndefined();
});

it('shows fixed copy and logs an unexpected settings failure without the token', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    h.storageError = new Error(`storage broke for ${issued}`);
    await startBackground();
    const reply = await new Promise((resolve) => {
      h.onMessage?.({ type: 'sync-enable', url: server, token: issued }, dashboard, resolve);
    });
    expect(reply).toEqual({ ok: false, error: 'Sync settings couldn’t be updated.' });
    const output = logged.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(output).toContain('storage broke');
    expect(output).not.toContain(issued);
  } finally {
    logged.mockRestore();
    h.storageError = undefined;
  }
});

it('takes the pairing request only from the extension’s own dashboard', async () => {
  await startBackground();
  for (const sender of [{ url: 'https://evil.example/' }, { url: 'chrome-extension://abc/popup.html' }, {}]) {
    expect(h.onMessage?.({ type: 'sync-pair', url: server, code: 'ABCD-2345' }, sender, () => {})).toBeUndefined();
  }
  expect(h.fetch).not.toHaveBeenCalled();
});

it('opens the welcome page after a fresh install, and only then', async () => {
  await startBackground();
  await h.installed?.({ reason: 'install' });
  await vi.waitFor(() => expect(h.create).toHaveBeenCalledWith(dashboard));
  h.create.mockClear();
  await h.installed?.({ reason: 'update' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(h.create).not.toHaveBeenCalled();
});
