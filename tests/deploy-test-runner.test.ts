// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'run-all-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const script = (name: string, body: string) => writeFileSync(join(dir, name), `set -e\n${body}\n`);
const runAll = () => spawnSync('bash', ['deploy/tests/run-all.sh', dir], { encoding: 'utf8', timeout: 20_000 });

it('passes when every test script passes, and keeps their output to itself', () => {
  script('a.test.sh', 'echo quiet-a');
  script('b.test.sh', 'echo quiet-b');
  script('helper.sh', 'exit 1');
  const result = runAll();
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).toContain('2 test scripts, 0 failed.');
  expect(result.stdout).not.toContain('quiet-a');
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
