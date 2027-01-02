// @vitest-environment node
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ACCENT_IDS } from '../src/lib/accent';
import { readRequest, report, USAGE } from '../scripts/shot.mjs';

it('takes 1280 and 390 px outside the repository by default', () => {
  expect(readRequest(['/jobs/new'])).toMatchObject({
    page: '/jobs/new', kind: 'app', extension: false, full: false,
    shots: [1280, 390].map((width) => ({ width, path: join(tmpdir(), 'izipply-shots', `jobs-new-${width}.png`) })),
  });
});

it.each([
  ['/', 'app', false, 'home'],
  ['dashboard.html#settings', 'extension', true, 'dashboard-html-settings'],
  ['http://localhost:3000/board?view=list', 'url', false, 'localhost-3000-board-view-list'],
])('reads %s as the %s kind', (page, kind, extension, name) => {
  const request = readRequest([page, '--widths', '800', '--out', '/tmp/x']);
  expect(request).toMatchObject({ kind, extension, shots: [{ width: 800, path: `/tmp/x/${name}-800.png` }] });
});

it.each([
  [[], 'Name one page'],
  [['/board', '/calendar'], 'Name one page'],
  [['board'], 'not a path'],
  [['/board', '--widths', '390,wide'], 'Widths are'],
  [['/board', '--theme', 'pink'], 'Themes are'],
  [['https://example.com', '--theme', 'rose'], 'not to a URL'],
  [['/board', '--out', 'shots'], 'outside the repository'],
])('refuses %j', (argv, message) => {
  expect(() => readRequest(argv)).toThrow(message);
});

it('offers every theme the app has', () => {
  for (const theme of ACCENT_IDS) {
    expect(readRequest(['/board', '--theme', theme]).theme).toBe(theme);
    expect(USAGE).toContain(theme);
  }
});

it('says a clean page is clean, and names overflow, a failed page and errors otherwise', () => {
  const clean = { width: 1280, path: '/tmp/a.png', status: 200, overflow: { pixels: 0, elements: [] }, errors: [] };
  expect(report([clean])).toBe('1280px  /tmp/a.png\nNo sideways overflow and no console errors.');
  const bad = { width: 390, path: '/tmp/b.png', status: 404, overflow: { pixels: 210, elements: ['div.card'] }, errors: Array.from({ length: 7 }, (_, i) => `e${i}\n`) };
  expect(report([clean, bad]).split('\n')).toEqual([
    '1280px  /tmp/a.png', '390px  /tmp/b.png', '  page answered 404', '  scrolls 210px sideways: div.card',
    ...['e0', 'e1', 'e2', 'e3', 'e4'].map((error) => `  error: ${error}`), '  and 2 more errors',
  ]);
});

it('is where the worker guide sends agents for screenshots', () => {
  expect(readFileSync(join(import.meta.dirname, '../docs/agent-worker.md'), 'utf8')).toContain('scripts/shot.mjs');
});
