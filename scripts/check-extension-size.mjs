// Extension artifact budgets and delta reporting against a measured baseline.
//
// Check the built extension: pnpm build && node scripts/check-extension-size.mjs
//
// For concurrent feature work, save a baseline in this script's own output format from the base build (for example
// a v0.9.4 checkout after pnpm build, or a CI log), then compare the feature branch build against it:
//   node scripts/check-extension-size.mjs > /tmp/v0.9.4-budget.txt            # on the base checkout
//   node scripts/check-extension-size.mjs --baseline /tmp/v0.9.4-budget.txt   # on the feature branch
// --baseline also accepts another built dist/chrome-mv3 directory. It prints first-paint and total chunk deltas
// after the normal budget lines; caps and pass/fail behavior are unchanged.
import { closeSync, constants, fstatSync, globSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDist = new URL('../dist/chrome-mv3/', import.meta.url);
const ENTRY_PAGES = ['dashboard.html', 'popup.html', 'sidepanel.html'];
const FIRST_PAINT_BUDGET = 'Dashboard and popup';
const ALL_CHUNKS_BUDGET = 'Dashboard and popup (all chunks)';
/** Views loaded behind dynamic imports, so their chunks must exist but stay out of first paint. */
export const LAZY_VIEWS = ['AnswersPage', 'AppDrawer', 'AtsFitView', 'LocalBoard', 'SidePanelJobs', 'SidePanelToday', 'ProfilePage', 'SettingsPage', 'SidePanelFields', 'ToolsPage', 'Welcome'];

/** Module scripts and modulepreload links a page loads before first paint. */
export function entryScripts(html) {
  const paths = new Set();
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) ?? []) {
    const isScript = /^<script\b/i.test(tag) && /\btype="module"/i.test(tag);
    const isPreload = /^<link\b/i.test(tag) && /\brel="modulepreload"/i.test(tag);
    if (!isScript && !isPreload) continue;
    const url = /\b(?:src|href)="([^"]+)"/i.exec(tag)?.[1];
    if (!url) continue;
    const path = url.replace(/^\/+/, '').split(/[?#]/)[0];
    if (path.endsWith('.js')) paths.add(path);
  }
  return [...paths];
}

/** Static relative imports in built JS; dynamic `import(...)` is deliberately left out. */
export function staticImports(source) {
  const paths = new Set();
  for (const pattern of [/\bfrom\s*["']([^"']+)["']/g, /(?:^|[;}\n])\s*import\s*["']([^"']+)["']/g]) {
    for (const match of source.matchAll(pattern)) {
      if (match[1].startsWith('.')) paths.add(match[1]);
    }
  }
  return [...paths];
}

function resolveRelative(from, specifier) {
  const base = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const parts = (base + specifier.split(/[?#]/)[0]).split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** Every chunk loaded to render the dashboard or popup, following static imports recursively. */
export function initialChunkPaths(dist = defaultDist) {
  const root = typeof dist === 'string' ? dist : fileURLToPath(dist);
  const chunks = new Set(globSync('chunks/*.js', { cwd: root }));
  const queue = [];
  for (const page of ENTRY_PAGES) {
    const entries = entryScripts(readFileSync(join(root, page), 'utf8')).filter((path) => chunks.has(path));
    if (!entries.length) throw new Error(`${page} entry chunks missing. Run pnpm build first.`);
    queue.push(...entries);
  }
  const seen = new Set();
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const source = readFileSync(join(root, path), 'utf8');
    for (const specifier of staticImports(source)) {
      const resolved = resolveRelative(path, specifier);
      if (chunks.has(resolved) && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return [...seen].sort();
}

/** Checks that every lazy view has a built chunk and none of its chunks are loaded during first paint. */
export function lazyViewProblems(dist, initial = initialChunkPaths(dist)) {
  const root = typeof dist === 'string' ? dist : fileURLToPath(dist);
  const initialChunks = new Set(initial);
  const chunks = globSync('chunks/*.js', { cwd: root });
  const problems = [];
  for (const view of LAZY_VIEWS) {
    const matches = chunks.filter((path) => {
      const name = path.slice('chunks/'.length);
      return name === `${view}.js` || name.startsWith(`${view}-`);
    });
    if (!matches.length) {
      problems.push(`Lazy view ${view} chunk missing from chunks/. Run pnpm build first.`);
      continue;
    }
    for (const path of matches) {
      if (initialChunks.has(path)) {
        problems.push(`Lazy view ${view} loads in first paint (${path}); keep it behind a dynamic import.`);
      }
    }
  }
  return problems;
}

/** Measures every budget and checks it against its cap. */
export function measureExtensionSize({ dist = defaultDist } = {}) {
  const root = typeof dist === 'string' ? dist : fileURLToPath(dist);
  const initial = initialChunkPaths(root);
  const budgets = [
    // Earlier raised from 50 KB for the notifications check, badge and desktop notification clicks in the service worker.
    // Issue #170: 45,311 -> 45,300 bytes after shared code trimming; limit left at 54,000 for notification features.
    { name: 'Background', files: ['background.js'], limit: 54_000 },
    // First paint only: the entry scripts and everything they load statically. Lazy views stay out of it.
    // Issue #170: 290,095 -> 289,667 bytes. Tightened from 360,000 to 300,000 (10,333 bytes headroom).
    // v0.9.4: 294,450 bytes after onboarding, pairing visuals, loading skeletons and dashboard sections (5,550 headroom).
    // v0.9.6 Chrome side panel: 295,187 -> 301,983 bytes. sidepanel.html joins first paint with the shared
    // PopupView (18,020 bytes) and the Chrome-only side-panel helper (2,578 bytes); raised to 306,000 (4,017 headroom).
    // Jobs in view: 305,170 -> 307,878 bytes. The shared next-step headline, the side panel's list state and the matcher,
    // which is its own chunk now that the lazy list uses it too. The list itself stays lazy. Raised to 308,000.
    // Picking a job in the side panel: 306,346 -> 308,422 bytes for the back button, the picked job's history line and
    // recording it without the page. The bottom line is lazy. Raised to 309,000.
    // Lining the list up with the page: 308,422 -> 309,899 bytes for the stored choice, the panel's side and the
    // one-line header. Raised to 310,500.
    // Dated statuses, the job's title and company, their icons and the lockup in the shared next step: 312,192 bytes. Raised to 312,500.
    // vite 8.3.8, a security update: 312,332 -> 312,638 bytes with no change to our code. Raised to 313,000.
    { name: 'Dashboard and popup', files: initial, limit: 313_000 },
    // Total-growth alarm, not a first-paint cap: every chunk the dashboard and popup can load, lazy ones included.
    // Issue #170: 416,886 -> 412,675 bytes. Tightened from 420,000 to 418,000 (5,325 bytes headroom).
    // Combining #166 onboarding, #167 pairing visuals, #168 loading skeletons and #171 dashboard section groups
    // brings this to 419,376 bytes; first paint stays well below 300,000 bytes, so the growth alarm moves to 422,000.
    // v0.9.6 Chrome side panel: 420,113 -> 441,663 bytes. The lazy SidePanelFields view is kept lean at 14,301 bytes
    // and the side panel page adds 4,191 entry + 2,578 helper bytes; raised to 446,000 (4,337 headroom).
    // #242 one-next-step redesign on top of #244: 448,352 bytes. The redesign alone measured 445,849; #244's LinkedIn,
    // survey and confirmation parsing in src/lib/job.ts reaches the shared status chunk too. Raised to 449,000.
    // Jobs in view: 448,647 -> 456,023 bytes, most of them the lazy SidePanelJobs view. Raised to 457,000.
    // #259 consent on first run: 456,023 -> 460,872 bytes for the disclosure, the popup and side panel gate and Welcome's
    // own chunk. Welcome left first paint, which fell from 307,878 to 305,941. Raised to 461,500.
    // Picking a job in the side panel and its bottom line with version and update notice: 461,277 -> 465,037. Raised to 466,000.
    // Lining the list up with the page: 465,070 -> 469,072 bytes, most of them the lazy lined-up rows. Raised to 470,000.
    // The job that opens inside the list, its filter and the dated statuses: 471,837 bytes. Raised to 472,500.
    // Headings that name a step rather than a role, and posting IDs after the apply step: 472,738 bytes. Raised to 473,300.
    { name: 'Dashboard and popup (all chunks)', files: ['chunks/*.js'], limit: 473_300 },
    // One budget per content script: each runs on its own pages, so a new script shouldn't eat the form filler's headroom.
    // Earlier raised from 65 KB / 75 KB to 72 KB / 80 KB for company metadata and posting section extraction in extractJob().
    // Issue #170: 70,715 -> 67,416 bytes after compacting shared rules, fill and content code. Tightened to 69,500.
    // Issue #241: LinkedIn Easy Apply, generic confirmation recovery, survey exclusion and LinkedIn/Revolut People
    // parsing add ~7.6 KB after trimming the shared shadow-DOM helper and reusing the button patterns; raised to 77,500.
    // The sensitive answers it never saves (#260) and the stale LinkedIn title it ignores (#266): 77,165 -> 77,648 bytes.
    // Consent (#264) and the filled-form counts (#258) add about 450 more; raised to 78,500.
    // Telling an application from any other form, and asking when unsure: 78,388 -> 80,466 bytes; raised to 81,000.
    { name: 'Form filler content script', files: ['content-scripts/content.js'], limit: 81_000 },
    // Earlier raised from 80 KB for Workday work history rows, degrees and the row-shortage note on the experience step,
    // then to 82.5 KB for reading the posting text, after trimming that feature by 1.3 KB.
    // Issue #170: 82,456 -> 78,837 bytes after compacting Workday flow and shared rules. Tightened to 80,500.
    // Issue #241: shares the same form-filler additions; raised to 89,000.
    // Same additions as the form filler: 88,583 -> 89,066 bytes; raised to 89,900.
    // Same additions as the form filler: 89,811 -> 91,888 bytes; raised to 92,400.
    { name: 'Workday form filler content script', files: ['content-scripts/workday.js'], limit: 92_400 },
    // Lazy: the background injects it only when someone opens the panel, never on page load.
    // Issue #170: 40,702 -> 39,747 bytes. Tightened from 45,000 to 43,000 (3,253 bytes headroom).
    // Issue #241: LinkedIn findApplication ID matching in the shared store adds ~200 bytes; raised to 43,300.
    { name: 'Side panel content script', files: ['content-scripts/panel.js'], limit: 43_300 },
    // Lazy: the side panel injects it only while it is open on a LinkedIn results page, to list that page's jobs.
    // Following where the cards are while the list is lined up: 8,306 -> 9,721 bytes; raised to 10,300.
    { name: 'LinkedIn job list content script', files: ['content-scripts/jobs.js'], limit: 10_300 },
    // Issue #170: 14,981 -> 14,354 bytes after trimming the sync link path and highlight rendering. Tightened to 14,800.
    // Jobs in view: 14,799 -> 14,803 bytes from the matcher's `shown` option; raised to 14,900.
    // Issue #259: the consent wait, 14,803 -> 15,211 bytes; raised to 15,500.
    { name: 'LinkedIn highlighter content script', files: ['content-scripts/linkedin.js'], limit: 15_500 },
  ];
  const lines = [];
  const problems = lazyViewProblems(root, initial);
  const measurements = [];
  for (const { name, files, limit } of budgets) {
    const paths = globSync(files, { cwd: root });
    if (!paths.length) throw new Error(`${name} artifact missing. Run pnpm build first.`);
    const bytes = paths.reduce((size, path) => size + statSync(join(root, path)).size, 0);
    const line = `${name} ${bytes} / ${limit} bytes`;
    lines.push(line);
    measurements.push({ name, bytes, limit });
    if (bytes > limit) problems.push(line);
  }
  return { measurements, lines, problems };
}

export function checkExtensionSize({ dist = defaultDist } = {}) {
  const { lines, problems } = measureExtensionSize({ dist });
  return { lines, problems };
}

/** Reads budget measurements from the script's own `name bytes / limit bytes` output lines. */
export function parseSizeReport(text) {
  const measurements = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^(.+) (\d+) \/ (\d+) bytes$/.exec(line.trim());
    if (!match) continue;
    measurements.push({ name: match[1], bytes: Number(match[2]), limit: Number(match[3]) });
  }
  return measurements;
}

/** Deltas from a measured baseline, keyed by budget name. Fails if any current budget was not measured in the baseline. */
export function compareExtensionSize(current, baseline) {
  const baselineByName = new Map(baseline.map(({ name, bytes }) => [name, bytes]));
  const missing = current.filter(({ name }) => !baselineByName.has(name)).map(({ name }) => name);
  if (missing.length) throw new Error(`Baseline is missing budgets: ${missing.join(', ')}`);
  const deltas = current.map(({ name, bytes, limit }) => {
    const baselineBytes = baselineByName.get(name);
    return { name, bytes, limit, baselineBytes, delta: bytes - baselineBytes };
  });
  const firstPaint = deltas.find(({ name }) => name === FIRST_PAINT_BUDGET);
  const total = deltas.find(({ name }) => name === ALL_CHUNKS_BUDGET);
  if (!firstPaint || !total) throw new Error('First-paint or all-chunks budget is missing from this run.');
  return { deltas, firstPaint, total };
}

const signed = (delta) => (delta > 0 ? `+${delta}` : String(delta));

/** Human-readable delta lines for the two budgets concurrent features report. */
export function formatDeltaLines({ firstPaint, total }) {
  return [
    `First-paint delta vs baseline: ${signed(firstPaint.delta)} bytes (${firstPaint.baselineBytes} -> ${firstPaint.bytes})`,
    `Total-chunks delta vs baseline: ${signed(total.delta)} bytes (${total.baselineBytes} -> ${total.bytes})`,
  ];
}

function parseArgs(argv) {
  let baseline;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--baseline') {
      baseline = argv[i + 1];
      i += 1;
      if (!baseline) throw new Error('--baseline needs a saved size report or built dist directory.');
    } else if (arg.startsWith('--baseline=')) {
      baseline = arg.slice('--baseline='.length);
      if (!baseline) throw new Error('--baseline needs a saved size report or built dist directory.');
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { baseline };
}

export function baselineMeasurements(path) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    if (!info.isDirectory()) {
      if (!info.isFile()) throw new Error(`Baseline must be a regular file or a build directory: ${path}`);
      const measurements = parseSizeReport(readFileSync(file, 'utf8'));
      if (!measurements.length) throw new Error(`Baseline has no budget lines: ${path}`);
      return measurements;
    }
  } finally {
    closeSync(file);
  }
  return measureExtensionSize({ dist: path }).measurements;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { baseline } = parseArgs(process.argv.slice(2));
    const { measurements, lines, problems } = measureExtensionSize();
    for (const line of lines) console.log(line);
    if (baseline) {
      const comparison = compareExtensionSize(measurements, baselineMeasurements(baseline));
      for (const line of formatDeltaLines(comparison)) console.log(line);
    }
    for (const problem of problems) {
      if (!lines.includes(problem)) console.error(problem);
    }
    if (problems.length) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
