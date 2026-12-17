import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { freePort } from './ports';
import { seedMutation } from './seed';

const run = promisify(execFile);
const root = new URL('..', import.meta.url).pathname;
const webRoot = `${root}web/`;
const webBin = (name: string) => `${webRoot}node_modules/.bin/${name}`;
const logs = `${root}e2e/output/logs`;
const maxBuffer = 10 * 1024 * 1024;

const docker = (...args: string[]) => run('docker', args);
const pnpm = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  run('pnpm', args, { cwd: root, env: { ...process.env, ...env }, maxBuffer });

async function until(what: string, timeoutMs: number, ready: () => Promise<boolean>, failure?: () => string | undefined) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const failed = failure?.();
    if (failed) throw new Error(failed);
    if (await ready().catch(() => false)) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(200);
  }
}

/**
 * Starts a throwaway Postgres and the web app on ports of their own, creates a device token and seeds one job.
 * The extension tests read the result from environment variables. The returned function removes everything.
 */
export default async function globalSetup() {
  rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });

  const container = `jobfill-e2e-${process.pid}-${randomBytes(3).toString('hex')}`;
  let web: ChildProcess | undefined;

  const stop = async (child: ChildProcess | undefined) => {
    if (!child?.pid || child.exitCode !== null) return;
    // The server is a process group (next, its workers); signal all of it.
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    await Promise.race([new Promise((done) => child.once('exit', done)), sleep(5000)]);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  };

  const teardown = async () => {
    await stop(web);
    await docker('rm', '--force', '--volumes', container).catch((error) => console.error(`Could not remove the test database container ${container}:`, error));
  };

  const setupStart = Date.now();
  const mark = (phase: string) => console.log(`[e2e setup +${((Date.now() - setupStart) / 1000).toFixed(1)}s] ${phase}`);
  try {
    mark('start');
    if (process.env.JOBFILL_E2E_SKIP_BUILD !== '1' || !existsSync(`${root}dist/chrome-mv3/manifest.json`)) {
      console.log('Building the extension…');
      await pnpm(['build']);
    }
    mark('extension ready');

    const dbPort = await freePort();
    const port = await freePort();
    const server = `http://127.0.0.1:${port}`;
    const env = {
      DATABASE_URL: `postgres://jobfill:jobfill@127.0.0.1:${dbPort}/jobfill`,
      // Dummy values: the test needs neither Google nor Gmail.
      OWNER_EMAIL: 'owner@example.com',
      GOOGLE_CLIENT_ID: 'e2e-client-id',
      GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
      BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
      BETTER_AUTH_URL: server,
      // The public pages build their canonical, hreflang and sitemap URLs from this.
      SITE_URL: server,
      // Sign-in is skipped only in development mode, so the app runs with `next dev`.
      DEV_SKIP_SIGN_IN: '1',
      NODE_ENV: 'development',
    };

    // Start Postgres and the dev server together: Next compiles while the container comes up and migrates.
    await docker(
      'run', '--detach', '--rm', '--name', container, '--label', 'jobfill-e2e=1',
      '--env', 'POSTGRES_USER=jobfill', '--env', 'POSTGRES_PASSWORD=jobfill', '--env', 'POSTGRES_DB=jobfill',
      '--publish', `127.0.0.1:${dbPort}:5432`,
      'mirror.gcr.io/library/postgres:17-alpine', '-c', 'fsync=off',
    );
    const postgresReady = until('Postgres', 60_000, async () => {
      await docker('exec', container, 'pg_isready', '--host', '127.0.0.1', '--username', 'jobfill');
      return true;
    });

    web = spawn(webBin('next'), ['dev', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: webRoot, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = createWriteStream(`${logs}/web.log`);
    web.stdout?.pipe(log);
    web.stderr?.pipe(log);
    let exited = false;
    web.once('exit', () => { exited = true; });

    const migrated = postgresReady.then(() =>
      run(webBin('drizzle-kit'), ['migrate'], { cwd: webRoot, env: { ...process.env, ...env }, maxBuffer }));
    await migrated;
    mark('postgres ready and migrated');

    const serverReady = until(
      'the web app', 120_000,
      async () => (await fetch(`${server}/api/health`)).status === 204,
      () => (exited ? `The web app exited early (a \`next dev\` already running in web/ causes this):\n${readFileSync(`${logs}/web.log`, 'utf8').slice(-1500)}` : undefined),
    );

    // Create the device token in parallel with startup and migration; it only needs Postgres.
    const tokenPromise = migrated.then(() =>
      run(webBin('tsx'), ['scripts/e2e-token.ts'], { cwd: webRoot, env: { ...process.env, ...env }, maxBuffer }));
    const [, { stdout }] = await Promise.all([serverReady, tokenPromise]);
    mark('server ready and token created');
    const token = stdout.trim();

    // Seed through the sync API, as a device would, while compiling the board page for the first test.
    const seededPromise = fetch(`${server}/api/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(seedMutation()),
    });
    const boardPromise = fetch(`${server}/board`);
    const [seeded] = await Promise.all([seededPromise, boardPromise]);
    if (!seeded.ok) throw new Error(`Seeding the job failed: ${seeded.status} ${await seeded.text()}`);
    mark('seeded and board compiled');

    process.env.E2E_SERVER = server;
    process.env.E2E_TOKEN = token;
    process.env.E2E_DATABASE_URL = env.DATABASE_URL;
  } catch (error) {
    await teardown();
    throw error;
  }

  return teardown;
}
