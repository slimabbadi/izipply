import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { hashInputs, isBuildFresh, writeBuildStamp } from './build-cache';
import { createDeviceToken } from './db';
import { freePort } from './ports';

const run = promisify(execFile);
const root = new URL('..', import.meta.url).pathname;
const webRoot = `${root}web/`;
const webBin = (name: string) => `${webRoot}node_modules/.bin/${name}`;
const logs = `${root}e2e/output/logs`;
const maxBuffer = 10 * 1024 * 1024;

const docker = (...args: string[]) => run('docker', args);
const pnpm = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  run('pnpm', args, { cwd: root, env: { ...process.env, ...env }, maxBuffer });

const EXT_INPUTS = ['package.json', 'pnpm-lock.yaml', 'wxt.config.ts', 'tsconfig.json', 'src', 'public'];
const WEB_INPUTS = [
  'package.json', 'pnpm-lock.yaml', 'src/lib',
  'web/package.json', 'web/next.config.ts', 'web/tsconfig.json',
  'web/app', 'web/components', 'web/lib', 'web/public', 'web/proxy.ts',
];

async function until(what: string, timeoutMs: number, ready: () => Promise<boolean>) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await ready().catch(() => false)) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(100);
  }
}

async function ensureExtensionBuild(): Promise<void> {
  const manifest = `${root}dist/chrome-mv3/manifest.json`;
  if (process.env.JOBFILL_E2E_SKIP_BUILD === '1' && existsSync(manifest)) return;
  const stamp = `${root}dist/.e2e-ext-hash`;
  const hash = hashInputs(root, EXT_INPUTS);
  if (isBuildFresh(stamp, manifest, hash)) return;
  console.log('Building the extension…');
  await pnpm(['build']);
  writeBuildStamp(stamp, hash);
}

async function ensureWebBuild(): Promise<void> {
  const buildId = `${webRoot}.next/BUILD_ID`;
  if (process.env.JOBFILL_E2E_SKIP_WEB_BUILD === '1' && existsSync(buildId)) return;
  const stamp = `${webRoot}.next/.e2e-web-hash`;
  const hash = hashInputs(root, WEB_INPUTS);
  if (isBuildFresh(stamp, buildId, hash)) return;
  console.log('Building the web app…');
  await pnpm(['--filter', 'jobfill-web', 'build']);
  writeBuildStamp(stamp, hash);
}

/**
 * Prepares cached extension + web production builds and starts a single throwaway tmpfs Postgres
 * container with a migrated template database and device token. Each Playwright worker clones
 * the template database and runs its own fast `next start` server.
 */
export default async function globalSetup() {
  rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });

  const container = `jobfill-e2e-${process.pid}-${randomBytes(3).toString('hex')}`;
  let startedContainer = false;

  const teardown = async () => {
    if (!startedContainer) return;
    await docker('rm', '--force', '--volumes', container).catch((error) =>
      console.error(`Could not remove the test database container ${container}:`, error));
  };

  try {
    const dbPort = await freePort();
    const pgBaseUrl = `postgres://jobfill:jobfill@127.0.0.1:${dbPort}`;
    const templateDb = 'jobfill';
    const templateDbUrl = `${pgBaseUrl}/${templateDb}`;
    const authSecret = randomBytes(32).toString('base64');

    // Start Postgres on tmpfs while checking/building extension and web bundles in parallel.
    const postgresPromise = (async () => {
      await docker(
        'run', '--detach', '--rm', '--name', container, '--label', 'jobfill-e2e=1',
        '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=1g',
        '--env', 'POSTGRES_USER=jobfill', '--env', 'POSTGRES_PASSWORD=jobfill', '--env', `POSTGRES_DB=${templateDb}`,
        '--publish', `127.0.0.1:${dbPort}:5432`,
        'mirror.gcr.io/library/postgres:17-alpine',
        '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off',
        '-c', 'max_connections=200',
      );
      startedContainer = true;
      await until('Postgres', 60_000, async () => {
        await docker('exec', container, 'pg_isready', '--host', '127.0.0.1', '--username', 'jobfill');
        return true;
      });
      await run(webBin('drizzle-kit'), ['migrate'], {
        cwd: webRoot,
        env: { ...process.env, DATABASE_URL: templateDbUrl },
        maxBuffer,
      });
      return createDeviceToken(templateDbUrl, 'E2E test');
    })();

    const [token] = await Promise.all([postgresPromise, ensureExtensionBuild(), ensureWebBuild()]);

    process.env.E2E_PG_BASE_URL = pgBaseUrl;
    process.env.E2E_TEMPLATE_DB = templateDb;
    process.env.E2E_TOKEN = token;
    process.env.E2E_AUTH_SECRET = authSecret;
  } catch (error) {
    await teardown();
    throw error;
  }

  return teardown;
}
