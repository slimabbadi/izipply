// Renders the three how-it-works diagrams from the landing page components to docs/images/ at 2x.
// It starts a throwaway Next dev server on a free port (own build folder), opens the development-only
// fixture route in Chromium and screenshots each figure in light and dark. Run it from the repo root:
//   node scripts/render-diagrams.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const root = new URL('..', import.meta.url).pathname;
const distDir = '.next-diagrams';
const outputDir = join(root, 'docs/images');
const diagrams = ['fill', 'replies', 'data'];
const themes = ['light', 'dark'];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null) return;
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  await Promise.race([new Promise((done) => child.once('exit', done)), sleep(5000)]);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const web = spawn('pnpm', ['--dir', 'web', 'exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: root,
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    NODE_ENV: 'development',
    DEV_SKIP_SIGN_IN: '1',
    NEXT_DIST_DIR: distDir,
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://jobfill:jobfill@127.0.0.1:1/jobfill',
  },
});

let log = '';
web.stdout?.on('data', (chunk) => { log = (log + chunk.toString()).slice(-8000); });
web.stderr?.on('data', (chunk) => { log = (log + chunk.toString()).slice(-8000); });
let exited = false;
web.once('exit', () => { exited = true; });

const cleanup = async () => {
  await stop(web);
  rmSync(join(root, 'web', distDir), { recursive: true, force: true });
};
process.on('SIGINT', () => { cleanup().finally(() => process.exit(130)); });
process.on('SIGTERM', () => { cleanup().finally(() => process.exit(143)); });

let browser;
try {
  const fixture = `${origin}/en/diagrams?theme=dark`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) throw new Error(`The web app exited before the fixture was ready.\n${log}`);
    if (await fetch(fixture).then((response) => response.ok, () => false)) break;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for the diagrams fixture.\n${log}`);
    await sleep(500);
  }

  mkdirSync(outputDir, { recursive: true });
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1200 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const page = await context.newPage();
  for (const theme of themes) {
    await page.goto(`${origin}/en/diagrams?theme=${theme}`, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await document.fonts.load('14px "Geist Variable"');
      await document.fonts.ready;
    });
    for (const id of diagrams) {
      const figure = page.locator(`figure[data-diagram="${id}"]`);
      await figure.waitFor({ state: 'visible' });
      const path = join(outputDir, `how-it-works-${id}-${theme}.png`);
      await figure.screenshot({ path, animations: 'disabled' });
      console.log(path);
    }
  }
} catch (error) {
  await cleanup();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await cleanup();
}
