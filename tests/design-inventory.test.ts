// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// DESIGN.md's "Inventory" lists the shared classes and components so a new element reuses one instead of drifting
// from it. This keeps the list honest in both directions: nothing shared goes unlisted, and nothing listed has gone.
const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

const design = read('DESIGN.md');
const inventory = design.slice(design.indexOf('### Inventory'), design.indexOf('\n## Motion'));
const section = (name: string) => inventory.slice(inventory.indexOf(`#### ${name}`)).split(/\n#### /)[0]!;

/** The cells of each table row below the header: [cell, cell, ...] with the markdown kept. */
const rows = (markdown: string) =>
  markdown.split('\n').filter((line) => line.startsWith('| ')).slice(2).map((line) => line.split(/ \| /).map((cell) => cell.replace(/^\| |\ \|$/g, '').trim()));
const links = (cell: string) => [...cell.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]!);
const ticks = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);

/** PascalCase components exported from a shared folder: `export function X`, `export const X`, `export { X } from`. */
function exportedComponents(dir: string) {
  const found: { name: string; file: string }[] = [];
  for (const entry of readdirSync(join(root, dir)).filter((name) => name.endsWith('.tsx'))) {
    const source = read(`${dir}/${entry}`);
    const names = [
      ...[...source.matchAll(/^export (?:default )?(?:async )?function ([A-Za-z0-9_]+)/gm)].map((match) => match[1]!),
      ...[...source.matchAll(/^export const ([A-Za-z0-9_]+)\b/gm)].map((match) => match[1]!),
      ...[...source.matchAll(/^export \{([^}]+)\} from/gm)].flatMap((match) => match[1]!.split(',').map((name) => name.trim().split(/\s+as\s+/).pop()!)),
    ];
    for (const name of names) if (/^[A-Z][a-z0-9]/.test(name) && /[a-z]/.test(name) && !/^[A-Z0-9_]+$/.test(name)) found.push({ name, file: `${dir}/${entry}` });
  }
  return found;
}

describe('DESIGN.md inventory', () => {
  it('exists, with both tables', () => {
    expect(inventory.length).toBeGreaterThan(0);
    expect(rows(section('Classes')).length).toBeGreaterThan(10);
    expect(rows(section('Components')).length).toBeGreaterThan(10);
  });

  it('lists every component exported from src/ui and web/components', () => {
    const listed = new Set(rows(section('Components')).flatMap(([name]) => ticks(name!)));
    const missing = ['src/ui', 'web/components'].flatMap(exportedComponents).filter(({ name }) => !listed.has(name)).map(({ name, file }) => `${name} (${file})`);
    expect(missing, 'Add each to the Components table in DESIGN.md "Inventory", in the same PR that adds it.').toEqual([]);
  });

  it('points every listed file at a file that exists', () => {
    const paths = [...inventory.matchAll(/\]\(([^)#]+)\)/g)].map((match) => match[1]!);
    expect(paths.filter((path) => !existsSync(join(root, path)))).toEqual([]);
  });

  it('lists each component beside a file that exports it', () => {
    const stale = rows(section('Components')).flatMap(([names, file]) =>
      ticks(names!).filter((name) => !links(file!).some((path) => new RegExp(`\\b${name}\\b`).test(read(path)))).map((name) => `${name} is not in ${links(file!).join(', ')}`));
    expect(stale).toEqual([]);
  });

  it('lists each class beside a stylesheet that defines it', () => {
    const stale = rows(section('Classes')).flatMap(([, classes, files]) =>
      ticks(classes!).filter((name) => name.startsWith('.'))
        .filter((name) => !links(files!).some((path) => new RegExp(`${name.replace('.', '\\.')}(?![\\w-])`).test(read(path))))
        .map((name) => `${name} is not defined in ${links(files!).join(', ')}`));
    expect(stale).toEqual([]);
  });

  it('is required reading: AGENTS.md says to reuse and to extend it', () => {
    const agents = read('AGENTS.md');
    expect(agents).toContain('DESIGN.md');
    expect(agents).toMatch(/Inventory/);
  });
});
