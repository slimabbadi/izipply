import base from '../playwright.config';

// scripts/shot.mjs runs this. The capture is not a spec file, so `pnpm e2e` never picks it up.
export default {
  ...base,
  testDir: '.',
  testMatch: 'shot.ts',
  testIgnore: [],
  globalSetup: './shot-setup.ts',
  outputDir: 'output/shot',
  workers: 1,
  retries: 0,
  reporter: 'line',
  use: {},
};
