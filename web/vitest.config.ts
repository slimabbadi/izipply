import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@shared-ui': dir('../src/ui'), '@shared': dir('../src/lib'), '@': dir('.') } },
  // Shared machine, and setup does real database work.
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    hookTimeout: 30_000,
    // Many files load their own PGlite. One worker per core took 9.3 GB on 20 cores and was no faster than 8.
    maxWorkers: Math.max(1, Math.min(8, availableParallelism() - 1)),
  },
});
