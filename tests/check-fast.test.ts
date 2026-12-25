// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts/check-fast.mjs');
let scratch: string;
let repo: string;

// Inherited GIT_* variables (a hook's, say) would point git at the real repository.
const env = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  PATH: `${join(scratch, 'bin')}:${process.env.PATH}`, CALLS: join(scratch, 'calls'),
});

function git(...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', env: env() });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function write(file: string, text = 'x\n') {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
}

function check(...args: string[]) {
  writeFileSync(join(scratch, 'calls'), '');
  const result = spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8', env: env() });
  return { ...result, calls: readFileSync(join(scratch, 'calls'), 'utf8').trim().split('\n').filter(Boolean) };
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'check-fast-'));
  repo = join(scratch, 'repo');
  mkdirSync(join(scratch, 'bin'));
  mkdirSync(repo);
  const pnpm = join(scratch, 'bin/pnpm');
  writeFileSync(pnpm, '#!/bin/sh\necho "$*" >> "$CALLS"\ncase "$*" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && echo "boom from $FAIL_ON" && exit 1;; esac\ncase "$*" in *"vitest list"*) case "$*" in *jobfill-web*) echo "${LIST_WEB:-[]}";; *) echo "[]";; esac;; esac\nexit 0\n');
  chmodSync(pnpm, 0o755);
  git('init', '-q', '-b', 'master');
  for (const file of ['src/kept.ts', 'src/gone.ts', 'src/committed.ts']) write(file);
  git('add', '.');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/master', 'HEAD');
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

it('lints committed, uncommitted and new files, and tests every workspace against the branch point', () => {
  const base = git('rev-parse', 'HEAD');
  write('src/committed.ts', 'changed\n');
  rmSync(join(repo, 'src/gone.ts'));
  git('add', '-A');
  git('commit', '-qm', 'work');
  write('src/kept.ts', 'changed\n');
  write('web/new file.tsx');
  write('notes.md');

  const result = check();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const lint = result.calls.find((call) => call.includes('eslint'));
  expect(lint).toBe('exec eslint --no-warn-ignored src/committed.ts src/kept.ts web/new file.tsx');
  expect(result.calls.filter((call) => call.includes(`vitest list --filesOnly --json --changed ${base}`))).toHaveLength(3);
  expect(result.calls).not.toContain('lint:css');
});

it('lints everything when a lint rule changes, and CSS when a stylesheet does', () => {
  write('eslint-rules/new.mjs');
  write('src/ui/a.css');
  const { calls } = check();
  expect(calls).toContain('exec eslint --no-warn-ignored .');
  expect(calls).toContain('lint:css');
});

it('leaves types and lint to the check whose result the push hook reuses once everything is committed', () => {
  write('src/kept.ts', 'changed\n');
  const full = 'exec node scripts/local-checks.mjs';
  expect(check().calls).not.toContain(full);
  git('commit', '-qam', 'work');
  const { calls } = check();
  expect(calls).toContain(full);
  expect(calls.filter((call) => /eslint|typecheck/.test(call))).toEqual([]);
});

it('runs the tests that import a change together with every test that reads files from disk', () => {
  write('tests/inventory.test.ts', "readFileSync('DESIGN.md');\n");
  write('tests/plain.test.ts');
  write('web/tests/data/deep.test.ts', "readdirSync('app');\n");
  process.env.LIST_WEB = JSON.stringify(['imports', 'data/deep'].map((name) => ({ file: join(realpathSync(repo), `web/tests/${name}.test.ts`) })));
  try {
    const result = check();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.calls.filter((call) => call.includes('vitest run')).sort()).toEqual([
      '--filter jobfill-web exec vitest run tests/data/deep.test.ts tests/imports.test.ts',
      'exec vitest run tests/inventory.test.ts',
    ]);
  } finally {
    delete process.env.LIST_WEB;
  }
});

it('fails when Vitest cannot say which tests a change affects', () => {
  process.env.LIST_WEB = 'not json';
  try {
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('could not list changed tests');
  } finally {
    delete process.env.LIST_WEB;
  }
});

it('takes the same machine-wide slot as the full check', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  for (const name of ['check', 'check:fast']) expect(scripts[name]).toMatch(/^node scripts\/heavy-lock\.mjs --check /);
});

it.each(['typecheck', 'eslint', 'vitest list', 'vitest run', 'local-checks'])('fails and shows the output when %s fails', (failOn) => {
  write('src/kept.ts', 'changed\n');
  write('tests/reads.test.ts', "readFileSync('a');\n");
  if (failOn === 'local-checks') {
    git('add', '.');
    git('commit', '-qm', 'work');
  }
  process.env.FAIL_ON = failOn;
  try {
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`boom from ${failOn}`);
    expect(result.stdout).not.toContain('Changed files pass');
  } finally {
    delete process.env.FAIL_ON;
  }
});

it('fails instead of checking nothing when the base is unknown', () => {
  const result = check('no-such-ref');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('no-such-ref');
  expect(result.calls).toEqual([]);
});
