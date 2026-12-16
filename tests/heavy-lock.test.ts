// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts/heavy-lock.mjs');
const waiting = 'Waiting for another izipply e2e run to finish…';
const scratch = mkdtempSync(join(tmpdir(), 'heavy-lock-'));
const emptyPath = join(scratch, 'no-flock');
mkdirSync(emptyPath);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The fallback only runs without flock on PATH, so tests give the script an empty PATH. */
const env = (lock: string, extra: Record<string, string> = {}) => ({
  ...process.env, CI: '', PATH: emptyPath, JOBFILL_HEAVY_LOCK_PATH: lock, ...extra,
});

it('runs the command while holding the mkdir lock, then releases it', () => {
  const lock = join(scratch, 'acquire.lock');
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c',
    'test -d "$LOCK" && read pid < "$LOCK/pid" && test "$pid" = "$PPID" && echo ran',
  ], { encoding: 'utf8', env: env(lock, { LOCK: lock }) });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('ran');
  expect(existsSync(lock)).toBe(false);
});

it('waits for a live holder, prints the waiting line once, then runs after it leaves', async () => {
  const lock = join(scratch, 'wait.lock');
  mkdirSync(lock);
  writeFileSync(join(lock, 'pid'), `${process.pid}\n`);
  const child = spawn(process.execPath, [script, '/bin/sh', '-c', 'echo ran'], {
    env: env(lock), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  const closed = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
  });
  for (let i = 0; i < 100 && !stdout.includes(waiting); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(existsSync(lock)).toBe(true);
  expect(stdout).toBe(`${waiting}\n`);
  rmSync(lock, { recursive: true, force: true });
  expect(await closed, stderr).toBe(0);
  expect(stdout).toBe(`${waiting}\nran\n`);
});

it('recovers a stale mkdir lock whose holder PID is gone', () => {
  const lock = join(scratch, 'stale.lock');
  const dead = spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' });
  expect(dead.status).toBe(0);
  mkdirSync(lock);
  writeFileSync(join(lock, 'pid'), dead.stdout.trim());
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo recovered'], {
    encoding: 'utf8', env: env(lock),
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe('recovered\n');
  expect(existsSync(lock)).toBe(false);
});

it('propagates the command exit code and its stdio', () => {
  const lock = join(scratch, 'exit.lock');
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo out; echo err >&2; exit 7'], {
    encoding: 'utf8', env: env(lock),
  });
  expect(result.status).toBe(7);
  expect(result.stdout).toBe('out\n');
  expect(result.stderr).toBe('err\n');
  expect(existsSync(lock)).toBe(false);
});

it('releases the lock and exits 130 when sent SIGINT', async () => {
  const lock = join(scratch, 'signal.lock');
  const child = spawn(process.execPath, [script, '/bin/sleep', '30'], {
    env: env(lock), stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
  });
  for (let i = 0; i < 100 && !existsSync(join(lock, 'pid')); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(readFileSync(join(lock, 'pid'), 'utf8').trim()).toBe(String(child.pid));
  child.kill('SIGINT');
  expect(await closed).toBe(130);
  expect(existsSync(lock)).toBe(false);
});

it('skips the lock in CI, where one job owns the machine', () => {
  const lock = join(scratch, 'ci.lock');
  mkdirSync(lock);
  writeFileSync(join(lock, 'pid'), `${process.pid}\n`);
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo ci'], {
    encoding: 'utf8', env: env(lock, { CI: 'true' }),
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe('ci\n');
  rmSync(lock, { recursive: true, force: true });
});
