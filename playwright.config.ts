import { defineConfig } from '@playwright/test';

// One shared server and database per shard, one browser profile per test. Tests run one at a time.
export default defineConfig({
  testDir: 'e2e',
  // Screenshot baselines come from Ubuntu 24.04 / CI's Chromium. Outside CI, only `pnpm e2e:visual` (Docker) runs them.
  testIgnore: process.env.CI || process.env.JOBFILL_E2E_VISUAL === '1' ? [] : ['**/00-visual.spec.ts'],
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? 'e2e/output/results',
  globalSetup: './e2e/global-setup.ts',
  workers: 1,
  // Shards may split tests within a file (bulk.spec.ts carries the bulk of the run), while workers stay at 1
  // because the tests in a shard share one server and database.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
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
