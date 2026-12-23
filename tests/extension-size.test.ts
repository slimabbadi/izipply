import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  baselineMeasurements,
  checkExtensionSize,
  compareExtensionSize,
  entryScripts,
  formatDeltaLines,
  initialChunkPaths,
  LAZY_VIEWS,
  measureExtensionSize,
  parseSizeReport,
  staticImports,
} from '../scripts/check-extension-size.mjs';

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
    'content-scripts/jobs.js': 'x',
    'content-scripts/linkedin.js': 'x',
  };
  for (const view of LAZY_VIEWS) base[`chunks/${view}-abc.js`] = '';
  for (const [path, content] of Object.entries({ ...base, ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const pages = (dashboard = 'chunks/entry.js', popup = 'chunks/popup.js', sidepanel = 'chunks/entry.js') => ({
  'dashboard.html': `<script type="module" crossorigin src="/${dashboard}"></script>`,
  'popup.html': `<script type="module" src="/${popup}"></script>`,
  'sidepanel.html': `<script type="module" crossorigin src="/${sidepanel}"></script>`,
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
  expect(lines).toContain('Dashboard and popup 175 / 312500 bytes');
  expect(lines).toContain('Dashboard and popup (all chunks) 375 / 473300 bytes');
});

it('fails the all-chunks budget when a lazy chunk grows, even though first paint still fits', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('', 100),
    'chunks/popup.js': padded('', 25),
    'chunks/lazy.js': padded('', 473_301),
  });
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain('Dashboard and popup (all chunks) 473426 / 473300 bytes');
  expect(problems.some((problem) => problem.startsWith('Dashboard and popup ') && !problem.startsWith('Dashboard and popup ('))).toBe(false);
});

it('fails the 312.5 KB first-paint budget when an initial chunk grows', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('', 312_501),
    'chunks/popup.js': padded('', 25),
  });
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain('Dashboard and popup 312526 / 312500 bytes');
  expect(problems.some((problem) => problem.startsWith('Dashboard and popup (all chunks) '))).toBe(false);
});

it('requires an entry script for each page, not just one', () => {
  for (const missing of ['dashboard.html', 'popup.html', 'sidepanel.html']) {
    const root = dist({
      ...pages(),
      [missing]: '<main>No entry script here</main>',
      'chunks/entry.js': '',
      'chunks/popup.js': '',
    });
    expect(() => checkExtensionSize({ dist: root }), missing).toThrow(`${missing} entry chunks missing`);
  }
});

it('fails when a lazy view has no built chunk', () => {
  const root = dist({ ...pages(), 'chunks/entry.js': '', 'chunks/popup.js': '' });
  rmSync(join(root, 'chunks/AnswersPage-abc.js'));
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain('Lazy view AnswersPage chunk missing from chunks/. Run pnpm build first.');
});

it('fails when a lazy view chunk loads in first paint', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': 'import"./AnswersPage-abc.js";',
    'chunks/popup.js': '',
  });
  const { problems } = checkExtensionSize({ dist: root });
  expect(problems).toContain(
    'Lazy view AnswersPage loads in first paint (chunks/AnswersPage-abc.js); keep it behind a dynamic import.',
  );
});

it('keeps the secondary pages and popup fit behind dynamic imports in source', () => {
  const app = readFileSync('src/entrypoints/dashboard/App.tsx', 'utf8');
  for (const view of ['ProfilePage', 'AnswersPage', 'ToolsPage', 'SettingsPage']) {
    expect(app).toContain(`lazy(() => import('./${view}')`);
  }
  expect(readFileSync('src/entrypoints/dashboard/Applications.tsx', 'utf8')).toContain("lazy(() => import('./LocalBoard')");
  expect(readFileSync('src/entrypoints/dashboard/Applications.tsx', 'utf8')).toContain("lazy(() => import('./AppDrawer')");
  expect(readFileSync('src/entrypoints/dashboard/AppDrawer.tsx', 'utf8')).toContain("lazy(() => import('./AtsFitView')");
  expect(readFileSync('src/entrypoints/sidepanel/SidePanel.tsx', 'utf8')).toContain("lazy(() => import('./SidePanelToday')");
  expect(readFileSync('src/entrypoints/sidepanel/SidePanel.tsx', 'utf8')).toContain("lazy(() => import('./SidePanelFields')");
  expect(readFileSync('src/entrypoints/sidepanel/SidePanel.tsx', 'utf8')).toContain("lazy(() => import('./SidePanelJobs')");
});

it('fails when a budget artifact is missing', () => {
  const root = dist({ ...pages(), 'chunks/entry.js': '', 'chunks/popup.js': '', 'chunks/extra.js': '' });
  rmSync(join(root, 'background.js'));
  expect(() => checkExtensionSize({ dist: root })).toThrow('Background artifact missing');
});

it('reports first-paint and total deltas against a baseline saved from the script output', () => {
  const baselineRoot = dist({
    ...pages(),
    'chunks/entry.js': padded('import"./shared.js";', 100),
    'chunks/popup.js': padded('', 25),
    'chunks/shared.js': padded('', 50),
    'chunks/lazy.js': padded('', 200),
  });
  const currentRoot = dist({
    ...pages(),
    'chunks/entry.js': padded('import"./shared.js";', 120),
    'chunks/popup.js': padded('', 25),
    'chunks/shared.js': padded('', 50),
    'chunks/lazy.js': padded('', 190),
  });
  const baselineText = measureExtensionSize({ dist: baselineRoot }).lines.join('\n');
  const current = measureExtensionSize({ dist: currentRoot }).measurements;
  const comparison = compareExtensionSize(current, parseSizeReport(baselineText));
  expect(comparison.firstPaint).toMatchObject({ name: 'Dashboard and popup', baselineBytes: 175, bytes: 195, delta: 20 });
  expect(comparison.total).toMatchObject({ name: 'Dashboard and popup (all chunks)', baselineBytes: 375, bytes: 385, delta: 10 });
  expect(formatDeltaLines(comparison)).toEqual([
    'First-paint delta vs baseline: +20 bytes (175 -> 195)',
    'Total-chunks delta vs baseline: +10 bytes (375 -> 385)',
  ]);
});

it('keeps each current budget limit on the runtime size deltas', () => {
  const root = dist({
    ...pages(),
    'chunks/entry.js': padded('', 100),
    'chunks/popup.js': padded('', 25),
    'chunks/lazy.js': padded('', 200),
  });
  const measured = measureExtensionSize({ dist: root });
  const comparison = compareExtensionSize(measured.measurements, measured.measurements);
  expect(comparison.firstPaint.delta).toBe(0);
  expect(comparison.firstPaint.limit).toBe(312_500);
  expect(comparison.total.limit).toBe(473_300);
  expect(comparison.deltas.map(({ name, limit }) => [name, limit])).toEqual(
    measured.measurements.map(({ name, limit }) => [name, limit]),
  );
  expect(comparison.deltas.every(({ delta, limit }) => delta === 0 && Number.isInteger(limit))).toBe(true);
});

it('parses only the script budget lines and keeps negative and zero deltas readable', () => {
  const baseline = parseSizeReport([
    'some CI log line',
    'Background 100 / 54000 bytes',
    'Dashboard and popup 300 / 300000 bytes',
    'Dashboard and popup (all chunks) 500 / 422000 bytes',
  ].join('\r\n'));
  expect(baseline).toHaveLength(3);
  const compare = (firstPaint: number, total: number) => compareExtensionSize(
    baseline.map((entry) => ({
      ...entry,
      bytes: entry.name === 'Dashboard and popup' ? firstPaint : entry.name === 'Dashboard and popup (all chunks)' ? total : entry.bytes,
    })),
    baseline,
  );
  expect(formatDeltaLines(compare(250, 500))).toEqual([
    'First-paint delta vs baseline: -50 bytes (300 -> 250)',
    'Total-chunks delta vs baseline: 0 bytes (500 -> 500)',
  ]);
});

it('rejects a baseline that did not measure every current budget', () => {
  const baseline = parseSizeReport('Dashboard and popup 175 / 300000 bytes\nDashboard and popup (all chunks) 375 / 422000 bytes');
  const current = measureExtensionSize({
    dist: dist({ ...pages(), 'chunks/entry.js': padded('', 100), 'chunks/popup.js': padded('', 25), 'chunks/lazy.js': padded('', 200) }),
  }).measurements;
  expect(() => compareExtensionSize(current, baseline)).toThrow('Baseline is missing budgets: Background');
});

it('loads measurements from a saved report or a build directory', () => {
  const root = dist({ ...pages(), 'chunks/entry.js': '', 'chunks/popup.js': '' });
  const measured = measureExtensionSize({ dist: root });
  const report = join(root, 'baseline.txt');
  writeFileSync(report, measured.lines.join('\n'));
  expect(baselineMeasurements(report)).toEqual(measured.measurements);
  expect(baselineMeasurements(root)).toEqual(measured.measurements);
});

it('rejects a regular baseline file with no budget lines', () => {
  const report = join(dist({}), 'baseline.txt');
  writeFileSync(report, 'incomplete build');
  expect(() => baselineMeasurements(report)).toThrow('Baseline has no budget lines');
});
