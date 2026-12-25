#!/usr/bin/env node
// Takes screenshots of one page and reports sideways overflow and console errors, so nobody has to write a browser
// script for that. It runs on the e2e helpers: a web app path gets a throwaway database and server with one seeded job.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const USAGE = `Usage: node scripts/shot.mjs <page> [options]

<page>       a web app path (/board), an extension page (dashboard.html#settings), or a full URL
--widths     comma-separated, default 1280,390
--theme      teal, yellow, indigo, orchid or rose, for the app's and the extension's own pages
--extension  load the extension too, for a page it adds something to
--full       the whole page instead of the first screen
--out        folder for the images, default ${join(tmpdir(), 'izipply-shots')}. Use one each for before and after.`;

const THEMES = ['teal', 'yellow', 'indigo', 'orchid', 'rose'];
const root = fileURLToPath(new URL('..', import.meta.url));

/** The request e2e/shot.ts carries out. Throws with a message for the person who typed the command. */
export function readRequest(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      widths: { type: 'string', default: '1280,390' }, theme: { type: 'string' }, extension: { type: 'boolean', default: false },
      full: { type: 'boolean', default: false }, out: { type: 'string', default: join(tmpdir(), 'izipply-shots') },
    },
  });
  const [page] = positionals;
  if (!page || positionals.length > 1) throw new Error('Name one page.');
  const extensionPage = /^[\w-]+\.html(?:[?#]|$)/.test(page);
  const kind = page.startsWith('/') ? 'app' : extensionPage ? 'extension' : 'url';
  if (kind === 'url' && !URL.canParse(page)) throw new Error(`"${page}" is not a path, an extension page or a URL.`);
  const widths = values.widths.split(',').map(Number);
  if (widths.some((width) => !Number.isInteger(width) || width < 200 || width > 5000)) throw new Error('Widths are whole numbers from 200 to 5000, such as 1280,390.');
  if (values.theme !== undefined && !THEMES.includes(values.theme)) throw new Error(`Themes are ${THEMES.join(', ')}.`);
  if (values.theme !== undefined && kind === 'url') throw new Error('A theme applies to the app and the extension, not to a URL.');
  const out = resolve(values.out);
  if (!relative(root, out).startsWith('..')) throw new Error('Save images outside the repository.');
  const name = page.replace(/^[a-z]+:\/*/i, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || 'home';
  return {
    page, kind, extension: values.extension || extensionPage, theme: values.theme, full: values.full, out,
    shots: [...new Set(widths)].map((width) => ({ width, path: join(out, `${[name, width, values.theme].filter(Boolean).join('-')}.png`) })),
  };
}

/** One line per image, then only what is wrong with it. */
export function report(shots) {
  return shots.flatMap(({ width, path, status, overflow, errors }) => [
    `${width}px  ${path}`,
    ...(status >= 400 ? [`  page answered ${status}`] : []),
    ...(overflow.pixels ? [`  scrolls ${overflow.pixels}px sideways: ${overflow.elements.join(', ') || 'no single element found'}`] : []),
    ...errors.slice(0, 5).map((error) => `  error: ${error.trim().replace(/\s+/g, ' ').slice(0, 200)}`),
    ...(errors.length > 5 ? [`  and ${errors.length - 5} more errors`] : []),
  ]).concat(shots.some((shot) => shot.overflow.pixels || shot.errors.length) ? [] : ['No sideways overflow and no console errors.']).join('\n');
}

function main() {
  if (process.argv.slice(2).some((arg) => arg === '--help' || arg === '-h')) {
    console.log(USAGE);
    return;
  }
  let request;
  try {
    request = readRequest(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  mkdirSync(request.out, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), 'izipply-shot-result-'));
  try {
    const result = join(scratch, 'result.json');
    const run = spawnSync(process.execPath, [join(root, 'scripts/heavy-lock.mjs'), 'playwright', 'test', '--config', 'e2e/shot.config.ts'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'node_modules/.bin')}${delimiter}${process.env.PATH}`, SHOT_REQUEST: JSON.stringify({ ...request, result }) },
    });
    if (run.status !== 0) {
      console.error(`The screenshots failed.\n${`${run.stdout}${run.stderr}`.trim().split('\n').slice(-40).join('\n')}`);
      process.exitCode = 1;
      return;
    }
    console.log(report(JSON.parse(readFileSync(result, 'utf8'))));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
