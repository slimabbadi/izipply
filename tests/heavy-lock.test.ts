// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts/heavy-lock.mjs');
const waiting = 'Waiting for another izipply check or e2e run to finish…';
const scratch = mkdtempSync(join(tmpdir(), 'heavy-lock-'));
const emptyPath = join(scratch, 'no-flock');
mkdirSync(emptyPath);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The fallback only runs without flock on PATH, so tests give the script an empty PATH. */
const env = (dir: string, extra: Record<string, string> = {}) => ({
  ...process.env, ORCH_METRICS_DIR: '', CI: '', PATH: emptyPath, IZIPPLY_HEAVY_LOCK_DIR: dir, IZIPPLY_HEAVY_SLOTS: '1', ...extra,
});

function spawnAsync(dir: string, command: string, args: string[], extra: Record<string, string> = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [script, command, ...args], {
      env: env(dir, extra), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

it('runs the command while holding one mkdir slot, then releases it', () => {
  const dir = join(scratch, 'acquire.d');
  const slot = join(dir, 'slot-0');
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c',
    'test -d "$SLOT" && read pid < "$SLOT/pid" && test "$pid" = "$PPID" && echo ran',
  ], { encoding: 'utf8', env: env(dir, { SLOT: slot }) });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('ran');
  expect(existsSync(slot)).toBe(false);
});

it.each([
  { mode: 'browser', flags: [], slots: '1' },
  { mode: 'full check with spare browser slots', flags: ['--check'], slots: '3' },
])('$mode waits for a live holder and reports the wait once', async ({ mode, flags, slots }) => {
  const dir = join(scratch, mode);
  const slot = join(dir, 'slot-0');
  mkdirSync(slot, { recursive: true });
  writeFileSync(join(slot, 'pid'), `${process.pid}\n`);
  const child = spawn(process.execPath, [script, ...flags, '/bin/sh', '-c', 'echo ran'], {
    env: env(dir, { IZIPPLY_HEAVY_SLOTS: slots, ORCH_METRICS_DIR: dir }), stdio: ['ignore', 'pipe', 'pipe'],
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
  expect(existsSync(slot)).toBe(true);
  expect(stdout).toBe(`${waiting}\n`);
  rmSync(slot, { recursive: true, force: true });
  expect(await closed, stderr).toBe(0);
  const [timing] = readdirSync(dir).filter((file) => file.endsWith('.wait-ms'));
  expect(Number(readFileSync(join(dir, timing!), 'utf8'))).toBeGreaterThan(0);
  expect(stdout.split('\n')).toEqual([waiting, expect.stringMatching(/^izipply lock wait: \d+ ms$/), 'ran', '']);
});

it('recovers a stale mkdir slot whose holder PID is gone', () => {
  const dir = join(scratch, 'stale.d');
  const slot = join(dir, 'slot-0');
  const dead = spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' });
  expect(dead.status).toBe(0);
  mkdirSync(slot, { recursive: true });
  writeFileSync(join(slot, 'pid'), dead.stdout.trim());
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo recovered'], {
    encoding: 'utf8', env: env(dir),
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe('recovered\n');
  expect(existsSync(slot)).toBe(false);
});

it('propagates the command exit code and its stdio', () => {
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo out; echo err >&2; exit 7'], {
    encoding: 'utf8', env: env(join(scratch, 'exit.d')),
  });
  expect(result.status).toBe(7);
  expect(result.stdout).toBe('out\n');
  expect(result.stderr).toBe('err\n');
  expect(existsSync(join(scratch, 'exit.d', 'slot-0'))).toBe(false);
});

it('releases the slot and exits 130 when sent SIGINT', async () => {
  const dir = join(scratch, 'signal.d');
  const slot = join(dir, 'slot-0');
  const child = spawn(process.execPath, [script, '/bin/sleep', '30'], {
    env: env(dir), stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
  });
  for (let i = 0; i < 100 && !existsSync(join(slot, 'pid')); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(readFileSync(join(slot, 'pid'), 'utf8').trim()).toBe(String(child.pid));
  child.kill('SIGINT');
  expect(await closed).toBe(130);
  expect(existsSync(slot)).toBe(false);
});

it('skips the lock in CI, where one job owns the machine', () => {
  const dir = join(scratch, 'ci.d');
  const slot = join(dir, 'slot-0');
  mkdirSync(slot, { recursive: true });
  writeFileSync(join(slot, 'pid'), `${process.pid}\n`);
  const result = spawnSync(process.execPath, [script, '/bin/sh', '-c', 'echo ci'], {
    encoding: 'utf8', env: env(dir, { CI: 'true' }),
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe('ci\n');
  rmSync(dir, { recursive: true, force: true });
});

it('admits N runs at once when N slots are free', async () => {
  const dir = join(scratch, 'slots.d');
  const barrier = join(scratch, 'slots-barrier');
  const code = `
    const fs = process.getBuiltinModule('node:fs');
    fs.appendFileSync(process.env.BARRIER, 'x');
    const deadline = Date.now() + 2000;
    while (fs.readFileSync(process.env.BARRIER, 'utf8').length < 2 && Date.now() < deadline) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
    process.exit(fs.readFileSync(process.env.BARRIER, 'utf8').length >= 2 ? 0 : 9);
  `;
  const extra = { IZIPPLY_HEAVY_SLOTS: '2', BARRIER: barrier };
  const [first, second] = await Promise.all([
    spawnAsync(dir, process.execPath, ['-e', code], extra),
    spawnAsync(dir, process.execPath, ['-e', code], extra),
  ]);
  expect(first.code, first.stderr).toBe(0);
  expect(second.code, second.stderr).toBe(0);
  expect(readFileSync(barrier, 'utf8')).toBe('xx');
  expect(existsSync(join(dir, 'slot-0'))).toBe(false);
  expect(existsSync(join(dir, 'slot-1'))).toBe(false);
});

it('keeps the command exit status when timing storage is unavailable', async () => {
  const result = await spawnAsync(join(scratch, 'metrics'), '/bin/sh', ['-c', 'exit 9'], {
    ORCH_METRICS_DIR: join(scratch, 'missing'),
  });
  expect(result.code).toBe(9);
  expect(result.stderr).toContain('Could not record lock timing');
});
