import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const git = spawnSync('git', ['rev-parse', '--git-path', 'izipply-local-checks'], { encoding: 'utf8' });
const stamp = git.status === 0 ? git.stdout.trim() : undefined;

function fingerprint() {
  const hash = createHash('sha256');
  const pnpm = execFileSync('pnpm', ['--version'], { encoding: 'utf8' });
  hash.update(JSON.stringify([process.version, process.execPath, process.platform, process.arch, pnpm,
    process.env.NODE_OPTIONS, process.env.NODE_PATH, process.env.ESLINT_USE_FLAT_CONFIG]));
  function visit(dir, dependency = false) {
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name);
      if (['.git', 'video', 'e2e/output', 'node_modules/.cache', '.secrets'].includes(file)) continue;
      if (dependency && (file.endsWith('node_modules/.vite/vitest') || file.endsWith('node_modules/.vitest-cache'))) continue;
      const stat = lstatSync(file, { bigint: true });
      if (stat.isDirectory()) {
        if (!dependency && ['dist', '.output'].includes(name)) continue;
        if (!dependency && name.startsWith('.next')) {
          for (const sub of ['types', 'dev/types']) {
            try { visit(join(file, sub)); } catch (error) {
              if (error.code !== 'ENOENT') throw error;
            }
          }
        } else visit(file, dependency || name === 'node_modules');
      } else if (stat.isSymbolicLink()) {
        const target = readlinkSync(file);
        if (!dependency || relative('.', resolve(dir, target)).startsWith('..')) {
          throw new Error('untracked link target');
        }
        hash.update(JSON.stringify([file, target]));
      } else if (dependency || !/\.(?:[cm]?[jt]sx?|json|yaml|yml)$/.test(name)) {
        if (name.endsWith('.tsbuildinfo') || name.endsWith('.log')) continue;
        hash.update([file, stat.ino, stat.ctimeNs, stat.size, stat.mode].join('\0'));
      } else if (stat.isFile()) {
        hash.update(JSON.stringify([file, Number(stat.size)]));
        hash.update(readFileSync(file));
      }
    }
  }
  visit('.');
  return hash.digest('hex');
}

function key() {
  try {
    return fingerprint();
  } catch (error) {
    console.warn('Local check reuse unavailable:', error.message);
    return undefined;
  }
}

if (process.argv[2] === 'reuse') {
  const current = key();
  process.exitCode = 1;
  try {
    if (current && readFileSync(stamp, 'utf8') === current) process.exitCode = 0;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Cannot read local checks:', error.message);
  }
} else {
  if (stamp) rmSync(stamp, { force: true });
  const start = stamp && key();
  for (const args of [['-r', '--include-workspace-root', 'run', 'typecheck'], ['exec', 'eslint', '.']]) {
    const result = spawnSync('pnpm', args, { stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  if (start && start === key()) writeFileSync(stamp, start, { mode: 0o600 });
}
