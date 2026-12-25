// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const script = resolve('scripts/check-release-commit.sh');
const scratch = mkdtempSync(join(tmpdir(), 'release-commit-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) => execFileSync('git',
  ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const origin = join(scratch, 'origin');
const commit = (message: string) => {
  git(origin, 'commit', '-q', '--allow-empty', '-m', message);
  return git(origin, 'rev-parse', 'HEAD');
};
const clone = (...args: string[]) => {
  const dir = mkdtempSync(join(scratch, 'clone-'));
  git(scratch, 'clone', '-q', ...args, `file://${origin}`, dir);
  return dir;
};
const check = (cwd: string, ...args: string[]) =>
  spawnSync('bash', [script, ...args], { cwd, encoding: 'utf8' });

let older = '';
let head = '';
let unmerged = '';
beforeAll(() => {
  git(scratch, 'init', '-q', '-b', 'master', origin);
  older = commit('older');
  git(origin, 'switch', '-qc', 'feature');
  unmerged = commit('unmerged');
  git(origin, 'switch', '-q', 'master');
  head = commit('head');
  git(origin, 'tag', '-a', 'v1.0.0', '-m', 'release', head);
});

describe('the release commit check', () => {
  it('passes for a commit on master, the newest, an older one and an annotated tag', () => {
    const dir = clone();
    for (const ref of [head, older, 'v1.0.0']) {
      const result = check(dir, ref);
      expect(result.status, result.stderr).toBe(0);
    }
  });

  it('asks origin for master again, so a commit merged after the checkout passes', () => {
    const dir = clone();
    const later = commit('later');
    git(dir, 'fetch', '-q', 'origin', `${later}`);
    git(dir, 'update-ref', 'refs/remotes/origin/master', older);
    expect(check(dir, later).status).toBe(0);
  });

  it('blocks a commit that is not on master, one that does not exist, and no commit', () => {
    const dir = clone();
    for (const args of [[unmerged], ['0'.repeat(40)], []]) {
      expect(check(dir, ...args).status, args.join()).not.toBe(0);
    }
    expect(check(dir, unmerged).stderr).toContain('is not on master');
  });

  it('blocks in a shallow clone, even for the newest commit on master', () => {
    const dir = clone('--depth', '1');
    const result = check(dir, git(dir, 'rev-parse', 'HEAD'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('shallow clone');
  });

  it('blocks when master cannot be fetched, whatever an old copy says', () => {
    const dir = clone();
    git(dir, 'remote', 'set-url', 'origin', join(scratch, 'gone'));
    const result = check(dir, older);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Could not fetch master');
  });

  it('blocks outside a repository', () => {
    expect(check(scratch, head).status).not.toBe(0);
  });
});

it('is the first job of the release, and every other job needs it without a condition of its own', () => {
  const release = readFileSync('.github/workflows/release.yml', 'utf8');
  const jobs = new Map(release.split('\njobs:\n')[1]!.split(/^(?= {2}[\w-]+:\n)/m).filter((block) => /^ {2}[\w-]+:/.test(block))
    .map((block) => [/^ {2}([\w-]+):/.exec(block)![1]!, block]));
  const needs = (name: string) => (/^ {4}needs: (.+)$/m.exec(jobs.get(name)!)?.[1] ?? '').replace(/[[\]\s]/g, '').split(',').filter(Boolean);
  const reaches = (name: string): boolean => needs(name).some((need) => need === 'on-master' || reaches(need));

  expect([...jobs.keys()][0]).toBe('on-master');
  expect(jobs.get('on-master')).toContain('fetch-depth: 0');
  expect(jobs.get('on-master')).toContain('run: scripts/check-release-commit.sh "$GITHUB_SHA"');
  expect(jobs.size).toBeGreaterThan(4);
  for (const [name, block] of jobs) {
    if (name !== 'on-master') expect(reaches(name), name).toBe(true);
    expect(block, name).not.toMatch(/^ {4}if:|continue-on-error/m);
  }
});
