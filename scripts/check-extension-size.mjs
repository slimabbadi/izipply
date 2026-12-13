import { globSync, statSync } from 'node:fs';

const dist = new URL('../dist/chrome-mv3/', import.meta.url);
const budgets = [
  { name: 'Background', files: ['background.js'], limit: 50_000 },
  // Raised from 320 KB to 360 KB for local ATS fit scoring, DOCX/PDF text extraction, and the redesigned popup/drawer UI.
  { name: 'Dashboard and popup', files: ['chunks/*.js'], limit: 360_000 },
  // One budget per content script: each runs on its own pages, so a new script shouldn't eat the form filler's headroom.
  // Raised from 65 KB / 75 KB to 72 KB / 80 KB for company metadata and posting section extraction in extractJob().
  { name: 'Form filler content script', files: ['content-scripts/content.js'], limit: 72_000 },
  { name: 'Workday form filler content script', files: ['content-scripts/workday.js'], limit: 80_000 },
  // Lazy: the background injects it only when someone opens the panel, never on page load.
  { name: 'Side panel content script', files: ['content-scripts/panel.js'], limit: 45_000 },
  { name: 'LinkedIn highlighter content script', files: ['content-scripts/linkedin.js'], limit: 15_000 },
];

for (const { name, files, limit } of budgets) {
  const paths = globSync(files, { cwd: dist });
  if (!paths.length) throw new Error(`${name} artifact missing. Run pnpm build first.`);
  const bytes = paths.reduce((size, path) => size + statSync(new URL(path, dist)).size, 0);
  console.log(`${name} ${bytes} / ${limit} bytes`);
  if (bytes > limit) process.exitCode = 1;
}
