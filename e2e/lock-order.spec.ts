import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from './test';

// Row locks between two writers, against the real Postgres: the unit tests' database has a single connection.
const run = promisify(execFile);
const root = new URL('..', import.meta.url).pathname;

test('a rematch, adding a found application and storing an accepted email never deadlock', async () => {
  const { stdout } = await run('pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-lock-race.ts', '200', '8'], {
    cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL },
  });
  const result = JSON.parse(stdout.trim().split('\n').at(-1)!) as {
    linkedFirst: number; addedFirst: number; errors: string[]; inconsistent: unknown[];
    storeEmail: { rounds: number; accepted: number; errors: string[]; inconsistent: unknown[] };
  };

  expect(result.errors).toEqual([]);
  expect(result.inconsistent).toEqual([]);
  expect(result.linkedFirst + result.addedFirst).toBe(200);
  // Both orders happened, so the two really did overlap.
  expect(result.linkedFirst).toBeGreaterThan(0);
  expect(result.addedFirst).toBeGreaterThan(0);

  expect(result.storeEmail.errors).toEqual([]);
  expect(result.storeEmail.inconsistent).toEqual([]);
  expect(result.storeEmail.accepted).toBe(result.storeEmail.rounds);
});

test('two first purchases on separate connections both survive account initialization', async () => {
  const { stdout } = await run('pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-lock-race.ts', 'billing'], {
    cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL },
  });
  expect(JSON.parse(stdout.trim().split('\n').at(-1)!).purchases).toEqual(['txn_0', 'txn_1']);
});

test('one reused connection isolates accounts, sync tombstones, mail and revoked access', async () => {
  const { stdout } = await run('pnpm', ['--dir', 'web', 'exec', 'tsx', 'scripts/e2e-lock-race.ts', 'tenants'], {
    cwd: root, env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL },
  });
  expect(JSON.parse(stdout.trim().split('\n').at(-1)!).isolated).toBe(true);
});
