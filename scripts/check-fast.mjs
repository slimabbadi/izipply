#!/usr/bin/env node
// The check to run while editing: types, plus lint and tests for what changed since `base`
// (default: where this branch left origin/master), uncommitted and new files included.
//
//   node scripts/check-fast.mjs [base]
//
// It does not replace `pnpm check`. Vitest follows imports, so tests that read files from disk
// (design inventory, docs structure, lint probes) are not selected by those files, and typed lint
// rules can fail in an unchanged file. The deploy shell tests never run here.
import { spawn, spawnSync } from 'node:child_process';

const LINTED = /\.(?:ts|tsx|mts|mjs)$/;
// A change to the linter itself can fail any file.
const LINTS_EVERYTHING = /^(?:eslint\.config\.mjs|eslint-rules\/|package\.json|pnpm-lock\.yaml|\.pnpmfile\.cjs)/;

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.error?.message || '').trim()}`);
  }
  return result.stdout;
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
  const tests = ['exec', 'vitest', 'run', '--changed', base, '--passWithNoTests'];

  // Typed lint reads types that the typecheck generates, so it goes second.
  const typesThenLint = async () => {
    const types = await run('typecheck', ['-r', '--include-workspace-root', 'run', 'typecheck']);
    if (!files.length) return types;
    const label = files[0] === '.' ? 'lint (everything)' : `lint (${files.length} changed)`;
    return await run(label, ['exec', 'eslint', '--no-warn-ignored', ...files]) && types;
  };
  const results = await Promise.all([
    typesThenLint(),
    ...(changed.some((file) => file.endsWith('.css')) ? [run('lint:css', ['lint:css'])] : []),
    run('tests (extension)', tests),
    run('tests (web)', ['--filter', 'jobfill-web', ...tests]),
    run('tests (inbound)', ['--filter', 'jobfill-inbound', ...tests]),
  ]);
  const ok = results.every(Boolean);
  if (ok) console.log('Changed files pass. `pnpm check` is still the full check.');
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`check:fast: ${error.message}`);
  process.exitCode = 1;
});
