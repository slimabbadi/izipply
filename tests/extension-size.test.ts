import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkExtensionSize, entryScripts, initialChunkPaths, staticImports } from '../scripts/check-extension-size.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dist(files: Record<string, string | Buffer>) {
  const root = mkdtempSync(join(tmpdir(), 'extension-size-'));
  dirs.push(root);
  const base: Record<string, string> = {
    'background.js': 'x',
    'content-scripts/content.js': 'x',
    'content-scripts/workday.js': 'x',
    'content-scripts/panel.js': 'x',
    'content-scripts/linkedin.js': 'x',
  };
  for (const [path, content] of Object.entries({ ...base, ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const pages = (dashboard = 'chunks/entry.js', popup = 'chunks/popup.js') => ({
  'dashboard.html': `<script type="module" crossorigin src="/${dashboard}"></script>`,
  'popup.html': `<script type="module" src="/${popup}"></script>`,
});
const padded = (source: string, size: number) => source + ' '.repeat(size - source.length);

it('reads module scripts and modulepreload links regardless of attribute order', () => {
  expect(entryScripts(`
    <script type="module" src="/chunks/a.js"></script>
    <link crossorigin href="/chunks/b.js" rel="modulepreload">
    <link rel="stylesheet" href="/assets/a.css">
    <script src="/chunks/classic.js"></script>
  `)).toEqual(['chunks/a.js', 'chunks/b.js']);
});

it('finds static imports and leaves dynamic imports out', () => {
  const source = 'import{a}from"./a.js";import"./side.js";export{b}from"./b.js";const c=()=>import("./lazy.js");';
  expect(staticImports(source).sort()).toEqual(['./a.js', './b.js', './side.js']);
});

it('collects first-paint chunks from both pages and follows static imports recursively', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': 'import{a}from"./shared.js";const x=()=>import("./lazy.js");',
    'chunks/shared.js': 'export{z}from"./deep.js";import"./side.js";',
    'chunks/deep.js': '',
    'chunks/side.js': '',
    'chunks/lazy.js': '',
    'chunks/popup.js': '',
  });
  expect(initialChunkPaths(root)).toEqual([
    'chunks/deep.js', 'chunks/entry.js', 'chunks/popup.js', 'chunks/shared.js', 'chunks/side.js',
  ]);
});

it('counts lazy chunks in the all-chunks budget but not in first paint', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('import"./shared.js";', 100),
    'chunks/popup.js': padded('', 25),
    'chunks/shared.js': padded('', 50),
    'chunks/lazy.js': padded('', 200),
  });
  const { lines, problems } = checkExtensionSize({ dist: root });
  expect(problems).toEqual([]);
  expect(lines).toContain('Dashboard and popup 175 / 360000 bytes');
  expect(lines).toContain('Dashboard and popup (all chunks) 375 / 366000 bytes');
});

it('fails the all-chunks budget when a lazy chunk grows, even though first paint still fits', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('', 100),
    'chunks/popup.js': padded('', 25),
    'chunks/lazy.js': padded('', 366_001),
  });
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain('Dashboard and popup (all chunks) 366126 / 366000 bytes');
  expect(problems.some((problem) => problem.startsWith('Dashboard and popup ') && !problem.startsWith('Dashboard and popup ('))).toBe(false);
});

it('fails the 360 KB first-paint budget when an initial chunk grows', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('', 360_001),
    'chunks/popup.js': padded('', 25),
  });
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain('Dashboard and popup 360026 / 360000 bytes');
  expect(problems.some((problem) => problem.startsWith('Dashboard and popup (all chunks) '))).toBe(false);
});

it('fails when a budget artifact is missing', () => {
  const root = dist({ ...pages(), 'chunks/entry.js': '', 'chunks/popup.js': '', 'chunks/extra.js': '' });
  rmSync(join(root, 'background.js'));
  expect(() => checkExtensionSize({ dist: root })).toThrow('Background artifact missing');
});
