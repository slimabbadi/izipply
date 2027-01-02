#!/usr/bin/env node
// The check to run while editing and before a push that is not Critical (docs/agent-checks.md):
// types, plus lint and tests for what changed since `base` (default: where this branch left
// origin/master), uncommitted and new files included.
//
//   pnpm check:fast [base]
//
// With everything committed, it checks types and lints every file the way `pnpm check` does and saves
// the result, so the pre-push hook does not repeat them. The hook only reuses it on a clean tree.
//
// Vitest selects tests by import, so every test that reads files from disk (design inventory, docs
// structure) always runs too. CI still runs everything. Not covered here: tests that only start a
// script as a process, the deploy shell tests and, with uncommitted changes, typed lint rules that
// fail in an unchanged file.
import { spawn, spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';

const LINTED = /\.(?:ts|tsx|mts|mjs)$/;
// A change to the linter itself can fail any file.
const LINTS_EVERYTHING = /^(?:eslint\.config\.mjs|eslint-rules\/|package\.json|pnpm-lock\.yaml|\.pnpmfile\.cjs)/;

const READS_FILES = 'readFileSync|readdirSync|globSync|readFile\\(';
const WORKSPACES = [
  { name: 'extension', dir: '', pnpm: [] },
  { name: 'web', dir: 'web/', pnpm: ['--filter', 'jobfill-web'] },
  { name: 'inbound', dir: 'inbound/', pnpm: ['--filter', 'jobfill-inbound'] },
];

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.error?.message || '').trim()}`);
  }
  return result.stdout;
}

/** The workspace's tests that read files from disk, as paths inside the workspace. */
function fileReadingTests(dir) {
  const args = ['grep', '-lzE', '--untracked', READS_FILES, '--', `${dir}tests/*.test.*`];
  const result = spawnSync('git', args, { encoding: 'utf8' });
  // Exit 1 means no match.
  if (result.error || result.status > 1) {
    throw new Error(`git grep failed: ${(result.stderr || result.error?.message || '').trim()}`);
  }
  return result.stdout.split('\0').filter(Boolean).map((file) => file.slice(dir.length));
}

/** Asks Vitest which tests import a changed file. Throws when it cannot tell. */
function importingTests({ dir, pnpm }, base) {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', [...pnpm, 'exec', 'vitest', 'list', '--filesOnly', '--json', '--changed', base],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
      try {
        if (code !== 0) throw new Error(`exit ${code}`);
        resolve(JSON.parse(stdout).map(({ file }) => relative(join(process.cwd(), dir), file)));
      } catch (error) {
        reject(new Error(`could not list changed tests: ${error.message}\n${stdout}${stderr}`));
      }
    });
  });
}

/** Runs one check with its output held back, so parallel checks do not interleave. */
function run(name, args) {
  const start = performance.now();
  return new Promise((resolve) => {
    const child = spawn('pnpm', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const finish = (ok) => {
      if (!ok) console.log(output.trimEnd());
      console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  ${((performance.now() - start) / 1000).toFixed(1)}s`);
      resolve(ok);
    };
    child.once('error', (error) => { output += error.message; finish(false); });
    child.once('close', (code) => finish(code === 0));
  });
}

async function main() {
  process.chdir(git('rev-parse', '--show-toplevel').trim());
  const base = git('merge-base', 'HEAD', process.argv[2] ?? 'origin/master').trim();
  const changed = [
    ...git('diff', '--name-only', '--diff-filter=d', '-z', base).split('\0'),
    ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
  ].filter(Boolean);
  const files = changed.some((file) => LINTS_EVERYTHING.test(file)) ? ['.'] : changed.filter((file) => LINTED.test(file));
  const runTests = async (workspace) => {
    const name = `tests (${workspace.name})`;
    let selected;
    try {
      selected = [...new Set([...await importingTests(workspace, base), ...fileReadingTests(workspace.dir)])].sort();
    } catch (error) {
      console.log(`${error.message}\nFAIL  ${name}`);
      return false;
    }
    if (!selected.length) {
      console.log(`pass  ${name}  none affected`);
      return true;
    }
    return run(`${name}, ${selected.length} files`, [...workspace.pnpm, 'exec', 'vitest', 'run', ...selected]);
  };

  const committed = git('status', '--porcelain') === '';
  // Typed lint reads types that the typecheck generates, so it goes second.
  const typesThenLint = async () => {
    if (committed) return run('typecheck and lint (everything)', ['exec', 'node', 'scripts/local-checks.mjs']);
    const types = await run('typecheck', ['-r', '--include-workspace-root', 'run', 'typecheck']);
    if (!files.length) return types;
    const label = files[0] === '.' ? 'lint (everything)' : `lint (${files.length} changed)`;
    return await run(label, ['exec', 'eslint', '--no-warn-ignored', ...files]) && types;
  };
  const results = await Promise.all([
    typesThenLint(),
    ...(changed.some((file) => file.endsWith('.css')) ? [run('lint:css', ['lint:css'])] : []),
    ...WORKSPACES.map(runTests),
  ]);
  const ok = results.every(Boolean);
  if (ok) console.log('Changed files pass. Critical changes still need `pnpm check` before a push.');
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`check:fast: ${error.message}`);
  process.exitCode = 1;
});
