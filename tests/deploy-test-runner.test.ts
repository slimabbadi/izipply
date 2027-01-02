// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'run-all-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const script = (name: string, body: string) => writeFileSync(join(dir, name), `set -e\n${body}\n`);
const runAll = (env: Record<string, string> = {}) =>
  spawnSync('bash', ['deploy/tests/run-all.sh', dir], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...env } });

/** A child that ignores TERM and would outlive the script, then a wait no test should sit out. */
const hang = () => `echo started-hang\n(trap '' TERM; exec sleep 30) &\necho $! > "${dir}/child"\nsleep 30`;
const running = (pid: string) => {
  try {
    // A killed process stays listed as a zombie until it is reaped.
    return !/\) Z /.test(readFileSync(`/proc/${pid.trim()}/stat`, 'utf8'));
  } catch {
    return false;
  }
};

it('passes when every test script passes, and keeps their output to itself', () => {
  script('a.test.sh', 'echo quiet-a');
  script('b.test.sh', 'echo quiet-b');
  script('helper.sh', 'exit 1');
  const result = runAll();
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).toContain('2 test scripts, 0 failed.');
  expect(result.stdout).not.toContain('quiet-a');
});

it('never waits for its watchdog, even one that TERM does not end', () => {
  script('a.test.sh', `until [ -e "${dir}/deaf" ]; do :; done`);
  writeFileSync(join(dir, 'sleep'), `#!/usr/bin/env bash\ntrap '' TERM\ntouch "${dir}/deaf"\nPATH=\${PATH#*:}\nexec sleep "$@"\n`, { mode: 0o755 });
  const began = performance.now();
  expect(runAll({ PATH: `${dir}:${process.env.PATH}`, RUN_ALL_TIMEOUT: '4' }).status).toBe(0);
  expect(performance.now() - began).toBeLessThan(3_000);
});

it('runs every script after one fails, prints the failing logs and fails', () => {
  script('a.test.sh', 'echo broken-a; exit 3');
  script('b.test.sh', 'sleep 0.2; echo fine-b');
  script('c.test.sh', 'sleep 0.2; echo broken-c >&2; false');
  const result = runAll();
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('FAIL a.test.sh (exit 3)\nbroken-a');
  expect(result.stdout).toContain('ok   b.test.sh');
  expect(result.stdout).toContain('FAIL c.test.sh (exit 1)\nbroken-c');
  expect(result.stdout).toContain('3 test scripts, 2 failed.');
});

it('runs the scripts side by side', () => {
  // Each waits for the other to start, which one after the other never would.
  script('a.test.sh', `touch "${dir}/a"; for i in $(seq 100); do [ -e "${dir}/b" ] && exit 0; sleep 0.05; done; exit 1`);
  script('b.test.sh', `touch "${dir}/b"; for i in $(seq 100); do [ -e "${dir}/a" ] && exit 0; sleep 0.05; done; exit 1`);
  expect(runAll().status).toBe(0);
});

it('ends a script that runs past the limit, with its children, and prints its log', async () => {
  script('hang.test.sh', hang());
  script('ok.test.sh', 'true');
  const result = runAll({ RUN_ALL_TIMEOUT: '1' });
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain('FAIL hang.test.sh (timed out after 1 s, exit 143)\nstarted-hang');
  expect(result.stdout).toContain('ok   ok.test.sh');
  const child = readFileSync(join(dir, 'child'), 'utf8');
  await expect.poll(() => running(child)).toBe(false);
});

it('kills a script that ignores the first signal at the limit', () => {
  script('deaf.test.sh', "trap '' TERM\necho started-deaf\nsleep 30");
  const result = runAll({ RUN_ALL_TIMEOUT: '1', RUN_ALL_GRACE: '1' });
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain('FAIL deaf.test.sh (timed out after 1 s, exit 137)\nstarted-deaf');
});

// Many scripts, because a second signal that kills a cleanup only does so now and then.
const many = Array.from({ length: 40 }, (_, i) => i);
const scriptsWithCleanup = () => many.forEach((i) =>
  script(`s${i}.test.sh`, `trap 'touch "${dir}/cleaned-${i}"' EXIT\ntouch "${dir}/started-${i}"\nsleep 30`));
const missing = (what: string) => many.filter((i) => !existsSync(join(dir, `${what}-${i}`)));

it('lets every script clean up at the limit', () => {
  scriptsWithCleanup();
  expect(runAll({ RUN_ALL_TIMEOUT: '2' }).status).toBe(1);
  expect(missing('started')).toEqual([]);
  expect(missing('cleaned')).toEqual([]);
}, 20_000);

it('passes a cancel on to every script, so each can clean up', async () => {
  scriptsWithCleanup();
  const runner = spawn('bash', ['deploy/tests/run-all.sh', dir], { stdio: 'ignore' });
  const closed = new Promise((done) => runner.on('close', done));
  await expect.poll(() => missing('started'), { timeout: 15_000 }).toEqual([]);
  runner.kill('SIGTERM');
  expect(await closed).toBe(143);
  expect(missing('cleaned')).toEqual([]);
}, 20_000);

it('fails when it finds no test script', () => {
  script('helper.sh', 'true');
  const result = runAll();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('No *.test.sh found');
});

it('is how CI runs the script tests', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  expect(ci).toMatch(/^ {8}run: deploy\/tests\/run-all\.sh$/m);
});
