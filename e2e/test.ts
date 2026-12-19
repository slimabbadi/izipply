import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { closeE2eDb, withPgClient } from './db';
import { freePort } from './ports';
import { seedMutation } from './seed';

const root = new URL('..', import.meta.url).pathname;
const webRoot = `${root}web/`;
const webBin = (name: string) => `${webRoot}node_modules/.bin/${name}`;
const logsDir = `${root}e2e/output/logs`;
const TEMPLATE_LOCK_ID = 73291042;
const HYDRATED = 'html[data-hydrated="true"]';

/** Locator methods that build another locator without talking to the page. */
const LOCATOR_BUILDERS = new Set([
  'locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId',
  'filter', 'and', 'or', 'first', 'last', 'nth',
]);

/** Locator methods a lost click, fill or key press would turn into a 15 s timeout. */
const LOCATOR_ACTIONS = new Set([
  'click', 'dblclick', 'check', 'uncheck', 'setChecked', 'fill', 'clear', 'press', 'pressSequentially',
  'type', 'focus', 'blur', 'hover', 'selectOption', 'setInputFiles', 'tap', 'dragTo', 'dispatchEvent',
  'scrollIntoViewIfNeeded', 'selectText',
  // Layout reads: a measurement taken while the page is still streaming or its streamed page is
  // still hidden under loading.tsx sees elements that are not laid out yet.
  'evaluate', 'evaluateAll', 'evaluateHandle', 'boundingBox',
]);

const PAGE_BUILDERS = new Set([
  'locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId',
  'frameLocator',
]);

const PAGE_ACTIONS = new Set([
  'click', 'dblclick', 'check', 'uncheck', 'fill', 'press', 'type', 'focus', 'hover', 'selectOption',
  'setInputFiles', 'tap', 'dragAndDrop', 'dispatchEvent',
  // Layout reads: the same reason as the locator reads above, for calls made on the page itself.
  'evaluate', 'evaluateAll', 'evaluateHandle', 'boundingBox',
]);

const INPUT_OBJECTS = new Set(['keyboard', 'mouse', 'touchscreen']);

/**
 * Waits for the app's own hydration mark before an action on a server page, so the action cannot land
 * while Next is still streaming the HTML or React is still hydrating. The mark is set by HydrationMark
 * in RootDocument once the document's effects have run. Extension and fixture pages have no mark.
 */
function wrapPage(raw: Page): Page {
  let hydrated = false;
  raw.on('framenavigated', (frame) => {
    if (frame === raw.mainFrame()) hydrated = false;
  });

  const ensure = async () => {
    if (hydrated) return;
    const server = process.env.E2E_SERVER;
    if (!server || !raw.url().startsWith(server)) {
      hydrated = true;
      return;
    }
    await raw.waitForSelector(HYDRATED, { state: 'attached' });
    hydrated = true;
  };

  const wrapLocator = (locator: Locator): Locator => new Proxy(locator, {
    get(target, prop) {
      if (typeof prop === 'string' && LOCATOR_ACTIONS.has(prop)) {
        return async (...args: unknown[]) => {
          await ensure();
          return (target as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop]!(...args);
        };
      }
      if (typeof prop === 'string' && LOCATOR_BUILDERS.has(prop)) {
        return (...args: unknown[]) => {
          const next = (target as unknown as Record<string, (...a: unknown[]) => Locator>)[prop]!(...args);
          return wrapLocator(next);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const wrapInput = <T extends object>(input: T): T => new Proxy(input, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        await ensure();
        return value.apply(target, args);
      };
    },
  });

  let wrappedContext: BrowserContext | undefined;
  const wrapContext = (context: BrowserContext): BrowserContext => {
    if (wrappedContext) return wrappedContext;
    wrappedContext = new Proxy(context, {
      get(target, prop) {
        if (prop === 'newPage') {
          return async () => wrapPage(await target.newPage());
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return wrappedContext;
  };

  return new Proxy(raw, {
    get(target, prop) {
      if (typeof prop === 'string' && PAGE_BUILDERS.has(prop)) {
        return (...args: unknown[]) => {
          const next = (target as unknown as Record<string, (...a: unknown[]) => Locator>)[prop]!(...args);
          return wrapLocator(next);
        };
      }
      if (typeof prop === 'string' && PAGE_ACTIONS.has(prop)) {
        return async (...args: unknown[]) => {
          await ensure();
          return (target as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop]!(...args);
        };
      }
      if (typeof prop === 'string' && INPUT_OBJECTS.has(prop)) {
        return wrapInput(Reflect.get(target, prop, target) as object);
      }
      if (prop === 'context') {
        return () => wrapContext(target.context());
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

async function stopServer(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null) return;
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  await Promise.race([new Promise((done) => child.once('exit', done)), sleep(5000)]);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
}

/**
 * The shared e2e test. Every spec imports this instead of @playwright/test so no action can run against a
 * page that has not hydrated yet. A spec that imports base test directly fails tests/e2e-guards.test.ts.
 * Each worker gets its own cloned Postgres database and `next start` server, enabling full local parallelism.
 */
export const test = base.extend<object, { _workerServer: void }>({
  _workerServer: [async ({}, use, workerInfo) => {
    const pgBaseUrl = process.env.E2E_PG_BASE_URL!;
    const templateDb = process.env.E2E_TEMPLATE_DB ?? 'jobfill';
    const token = process.env.E2E_TOKEN!;
    const authSecret = process.env.E2E_AUTH_SECRET!;
    const adminUrl = `${pgBaseUrl}/postgres`;
    const dbName = `e2e_w${workerInfo.workerIndex}_${randomBytes(3).toString('hex')}`;
    const dbUrl = `${pgBaseUrl}/${dbName}`;

    // Serialize TEMPLATE clones with a Postgres advisory lock so concurrent workers never collide.
    await withPgClient(adminUrl, async (client) => {
      await client.query('SELECT pg_advisory_lock($1)', [TEMPLATE_LOCK_ID]);
      try {
        await client.query(`CREATE DATABASE "${dbName}" TEMPLATE "${templateDb}"`);
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [TEMPLATE_LOCK_ID]);
      }
    });

    const port = await freePort();
    const server = `http://127.0.0.1:${port}`;
    mkdirSync(logsDir, { recursive: true });
    const logPath = `${logsDir}/web-w${workerInfo.workerIndex}.log`;
    const log = createWriteStream(logPath);

    const web = spawn(webBin('next'), ['start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: webRoot,
      env: {
        ...process.env,
        DATABASE_URL: dbUrl,
        OWNER_EMAIL: 'owner@example.com',
        GOOGLE_CLIENT_ID: 'e2e-client-id',
        GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
        BETTER_AUTH_SECRET: authSecret,
        BETTER_AUTH_URL: server,
        SITE_URL: server,
        DEV_SKIP_SIGN_IN: '1',
        NODE_ENV: 'production',
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    web.stdout?.pipe(log);
    web.stderr?.pipe(log);
    let exited = false;
    web.once('exit', () => { exited = true; });

    try {
      const deadline = Date.now() + 60_000;
      for (;;) {
        if (exited) {
          throw new Error(`Worker ${workerInfo.workerIndex} web server exited early:\n${readFileSync(logPath, 'utf8').slice(-1500)}`);
        }
        if (await fetch(`${server}/api/health`).then((res) => res.status === 204, () => false)) break;
        if (Date.now() > deadline) throw new Error(`Timed out waiting for worker ${workerInfo.workerIndex} web server.`);
        await sleep(50);
      }

      const seeded = await fetch(`${server}/api/sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(seedMutation()),
      });
      if (!seeded.ok) throw new Error(`Seeding the job failed: ${seeded.status} ${await seeded.text()}`);

      process.env.E2E_SERVER = server;
      process.env.E2E_DATABASE_URL = dbUrl;

      await use();
    } finally {
      await stopServer(web);
      log.end();
      await closeE2eDb();
      await withPgClient(adminUrl, async (client) => {
        await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      }).catch((error) => console.error(`Could not drop worker database ${dbName}:`, error));
    }
  }, { scope: 'worker', auto: true }],

  page: async ({ page }, use) => {
    await use(wrapPage(page));
  },
});

export { expect };
