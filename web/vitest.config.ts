import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@shared-ui': dir('../src/ui'), '@shared': dir('../src/lib'), '@': dir('.') } },
  // Shared machine, and setup does real database work.
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 4, globalSetup: ['tests/global-setup.ts'], hookTimeout: 30_000 },
});
