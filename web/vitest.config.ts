import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@shared-ui': dir('../src/ui'), '@shared': dir('../src/lib'), '@': dir('.') } },
  // Shared machine, and setup does real database work.
  // Each file loads its own database: 2 workers stay under 4 GB, and 4 go over it.
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 2, globalSetup: ['tests/global-setup.ts'], hookTimeout: 30_000 },
});
