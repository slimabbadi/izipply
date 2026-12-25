// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// docs/design-inventory.md lists the shared classes and components so a new element reuses one instead of drifting
// from it. This keeps the list honest in both directions: nothing shared goes unlisted, and nothing listed has gone.
const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

const INVENTORY = 'docs/design-inventory.md';
const inventory = read(INVENTORY);
const section = (name: string) => inventory.slice(inventory.indexOf(`## ${name}`)).split(/\n## /)[0]!;

/** The cells of each table row below the header: [cell, cell, ...] with the markdown kept. */
const rows = (markdown: string) =>
  markdown.split('\n').filter((line) => line.startsWith('| ')).slice(2).map((line) => line.split(/ \| /).map((cell) => cell.replace(/^\| |\ \|$/g, '').trim()));
/** Linked files, from the repository root. */
const links = (cell: string) => [...cell.matchAll(/\]\(([^)#]+)[^)]*\)/g)].map((match) => join('docs', match[1]!));
const ticks = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);

const isComponentName = (name: string) => /^[A-Z][a-z0-9]/.test(name) && /[a-z]/.test(name) && !/^[A-Z0-9_]+$/.test(name);
const exportNames = (source: string, file: string) => {
  const names = [
    ...[...source.matchAll(/^export (?:default )?(?:async )?function ([A-Za-z0-9_]+)/gm)].map((match) => match[1]!),
    ...[...source.matchAll(/^export (?:default )?(?:async )?class ([A-Za-z0-9_]+)/gm)].map((match) => match[1]!),
    ...[...source.matchAll(/^export (?:const|let|var) ([A-Za-z0-9_]+)\b/gm)].map((match) => match[1]!),
    // Both local lists (`export { Foo }`) and re-exports (`export { Foo } from ...`).
    ...[...source.matchAll(/^export \{([^}]+)\}/gm)].flatMap((match) => match[1]!.split(',').map((item) => item.trim().split(/\s+as\s+/).pop()!)),
    // `export default Foo` (a named default export); anonymous default exports take the file's name.
    ...[...source.matchAll(/^export default ([A-Za-z_$][\w$]*)\s*(?:;|$)/gm)].map((match) => match[1]!),
  ];
  if (/^export default (?:async )?(?:function|class)\s*\(/m.test(source) || /^export default (?:async )?function\s*$/m.test(source)) {
    const base = file.split('/').pop()!.replace(/\.tsx$/, '');
    names.push(base.split(/[^A-Za-z0-9]+/).filter(Boolean).map((part) => part[0]!.toUpperCase() + part.slice(1)).join(''));
  }
  return names.filter(isComponentName);
};

/** PascalCase components exported from a shared folder and its subfolders, whatever the export syntax. */
function exportedComponents(dir: string, base = root) {
  const found: { name: string; file: string }[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(join(base, current), { withFileTypes: true })) {
      const path = `${current}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.tsx')) {
        const source = readFileSync(join(base, path), 'utf8');
        for (const name of new Set(exportNames(source, path))) found.push({ name, file: path });
      }
    }
  };
  walk(dir);
  return found;
}

describe('the design inventory', () => {
  it('exists, with both tables', () => {
    expect(inventory.length).toBeGreaterThan(0);
    expect(rows(section('Classes')).length).toBeGreaterThan(10);
    expect(rows(section('Components')).length).toBeGreaterThan(10);
  });

  it('lists every component exported from src/ui and web/components', () => {
    const listed = new Set(rows(section('Components')).flatMap(([name]) => ticks(name!)));
    const missing = ['src/ui', 'web/components'].flatMap((dir) => exportedComponents(dir)).filter(({ name }) => !listed.has(name)).map(({ name, file }) => `${name} (${file})`);
    expect(missing, `Add each to the Components table in ${INVENTORY}, in the same PR that adds it.`).toEqual([]);
  });

  it('points every listed file at a file that exists', () => {
    expect(links(inventory).filter((path) => !existsSync(join(root, path)))).toEqual([]);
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
    expect(agents).toContain(INVENTORY);
  });

  // Agents read DESIGN.md often, and more than half of it was these tables.
  it('stays out of DESIGN.md, which points to it instead', () => {
    const design = read('DESIGN.md');
    expect(design).toContain(`](${INVENTORY})`);
    const listed = new Set([...section('Classes').split('\n'), ...section('Components').split('\n')].filter((line) => /^\| .*`/.test(line)).map((line) => ticks(line)[0]));
    const repeated = design.split('\n').filter((line) => line.startsWith('|') && listed.has(ticks(line)[0]));
    expect(repeated, `Add these rows to ${INVENTORY}, not to DESIGN.md.`).toEqual([]);
  });

  it('scans subfolders and catches local, default and re-exported components', () => {
    const temp = mkdtempSync(join(tmpdir(), 'inventory-'));
    try {
      const ui = join(temp, 'src/ui');
      mkdirSync(join(ui, 'nested/deeper'), { recursive: true });
      writeFileSync(join(ui, 'nested/deeper/Folder.tsx'), 'export function Folder() { return null; }\n');
      writeFileSync(join(ui, 'Local.tsx'), 'function Inner() { return null; }\nexport { Inner };\n');
      writeFileSync(join(ui, 'DefaultNamed.tsx'), 'export default function DefaultNamed() { return null; }\n');
      writeFileSync(join(ui, 'DefaultRef.tsx'), 'function DefaultRef() { return null; }\nexport default DefaultRef;\n');
      writeFileSync(join(ui, 'AnonDefault.tsx'), 'export default function () { return null; }\n');
      writeFileSync(join(ui, 'Reexport.tsx'), "export { Card } from './Card';\n");
      expect(exportedComponents('src/ui', temp).map(({ name, file }) => `${name} ${file}`).sort()).toEqual([
        'AnonDefault src/ui/AnonDefault.tsx',
        'Card src/ui/Reexport.tsx',
        'DefaultNamed src/ui/DefaultNamed.tsx',
        'DefaultRef src/ui/DefaultRef.tsx',
        'Folder src/ui/nested/deeper/Folder.tsx',
        'Inner src/ui/Local.tsx',
      ]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
