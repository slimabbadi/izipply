import { globSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDist = new URL('../dist/chrome-mv3/', import.meta.url);
const ENTRY_PAGES = ['dashboard.html', 'popup.html'];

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

export function checkExtensionSize({ dist = defaultDist } = {}) {
  const root = typeof dist === 'string' ? dist : fileURLToPath(dist);
  const initial = initialChunkPaths(root);
  const budgets = [
    // Raised from 50 KB for the notifications check, badge and desktop notification clicks in the service worker,
    // then to 55 KB for extension status undo: the local history rule, one-undo memory and optional undid marker.
    { name: 'Background', files: ['background.js'], limit: 55_000 },
    // First paint only: the entry scripts and everything they load statically. The 360 KB limit is unchanged; lazy
    // views no longer spend it before the owner opens them.
    { name: 'Dashboard and popup', files: initial, limit: 360_000 },
    // Total-growth alarm, not a first-paint cap: every chunk the dashboard and popup can load, lazy ones included.
    // First paint stays at 360 KB; this catches code added anywhere in the extension pages while leaving room for new features.
    { name: 'Dashboard and popup (all chunks)', files: ['chunks/*.js'], limit: 420_000 },
    // One budget per content script: each runs on its own pages, so a new script shouldn't eat the form filler's headroom.
    // Raised from 65 KB / 75 KB to 72 KB / 80 KB for company metadata and posting section extraction in extractJob().
    { name: 'Form filler content script', files: ['content-scripts/content.js'], limit: 72_000 },
    // Raised from 80 KB for Workday work history rows, degrees and the row-shortage note on the experience step,
    // then to 82.5 KB for reading the posting text, after trimming that feature by 1.3 KB.
    { name: 'Workday form filler content script', files: ['content-scripts/workday.js'], limit: 82_500 },
    // Lazy: the background injects it only when someone opens the panel, never on page load.
    { name: 'Side panel content script', files: ['content-scripts/panel.js'], limit: 45_000 },
    { name: 'LinkedIn highlighter content script', files: ['content-scripts/linkedin.js'], limit: 15_000 },
  ];
  const lines = [];
  const problems = [];
  for (const { name, files, limit } of budgets) {
    const paths = globSync(files, { cwd: root });
    if (!paths.length) throw new Error(`${name} artifact missing. Run pnpm build first.`);
    const bytes = paths.reduce((size, path) => size + statSync(join(root, path)).size, 0);
    const line = `${name} ${bytes} / ${limit} bytes`;
    lines.push(line);
    if (bytes > limit) problems.push(line);
  }
  return { lines, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { lines, problems } = checkExtensionSize();
  for (const line of lines) console.log(line);
  if (problems.length) process.exitCode = 1;
}
