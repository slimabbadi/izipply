import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IGNORED_DIRS = new Set(['node_modules', '.next', '.next-nosite', '.wxt', '.output', 'dist', 'tests', 'output']);

const WEB_INPUTS = [
  'package.json', 'pnpm-lock.yaml', 'src/lib', 'src/ui',
  'web/package.json', 'web/next.config.ts', 'web/tsconfig.json',
  'web/app', 'web/components', 'web/lib', 'web/public', 'web/proxy.ts',
];

export function webBuildHash(root: string): string {
  return hashInputs(root, WEB_INPUTS);
}

function walk(base: string, rel: string, out: string[]): void {
  const full = join(base, rel);
  if (!existsSync(full)) return;
  const stats = statSync(full);
  if (stats.isFile()) {
    out.push(rel);
    return;
  }
  if (!stats.isDirectory()) return;
  const entries = readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    walk(base, join(rel, entry.name), out);
  }
}

export function hashInputs(root: string, paths: string[]): string {
  const files: string[] = [];
  for (const rel of paths) walk(root, rel, files);
  const hash = createHash('sha256');
  for (const rel of files) {
    const full = join(root, rel);
    hash.update(rel);
    hash.update('\0');
    hash.update(readFileSync(full));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function isBuildFresh(stampPath: string, artifactPath: string, expectedHash: string): boolean {
  if (!existsSync(artifactPath) || !existsSync(stampPath)) return false;
  try {
    return readFileSync(stampPath, 'utf8').trim() === expectedHash;
  } catch {
    return false;
  }
}

export function writeBuildStamp(stampPath: string, hash: string): void {
  mkdirSync(join(stampPath, '..'), { recursive: true });
  writeFileSync(stampPath, `${hash}\n`);
}
