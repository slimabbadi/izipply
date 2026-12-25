import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';

const localWorkers = () => {
  const override = Number(process.env.PLAYWRIGHT_WORKERS);
  if (Number.isInteger(override) && override > 0) return override;
  return Math.max(2, Math.min(8, Math.floor(availableParallelism() / 2)));
};

// One Postgres container with a template DB; each worker gets its own cloned DB and `next start` server.
export default defineConfig({
  testDir: 'e2e',
  // Screenshot baselines come from Ubuntu 24.04 / CI's Chromium. Outside CI, only `pnpm e2e:visual` (Docker) runs them.
  testIgnore: process.env.CI || process.env.JOBFILL_E2E_VISUAL === '1' ? [] : ['**/00-visual.spec.ts'],
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? 'e2e/output/results',
  globalSetup: './e2e/global-setup.ts',
  // CI's 4-vCPU runners take 2 workers each; ci.yml splits the suite across 4 of them.
  workers: process.env.CI ? 2 : localWorkers(),
  // Shards and local workers split tests across files and within files (bulk.spec.ts carries the bulk of the run).
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // The retry tells a flaky test from a broken one. It does not excuse it: a test that needed it fails the run.
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
    // Screenshots (e2e/00-visual.spec.ts): the baselines are Linux Chromium from the Playwright image, so a pixel that
    // moved is a change, not noise. Anything looser hides a 1px border drift, which is what they are there to catch.
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css', threshold: 0.1, maxDiffPixels: 0 },
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'e2e/output/report' }]] : 'list',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
