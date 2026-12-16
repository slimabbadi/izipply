// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Parallel branches used to conflict in DESIGN.md's Inventory, PRODUCT.md's "What syncs" and docs/USAGE.md's feature
// list because one item shared a line or paragraph with others. Each item now has its own line, sorted by name, so
// two branches adding different items change different lines. These checks fail when an item is out of order or
// wraps onto another line.
const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
const ticks = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);

function sectionBody(markdown: string, heading: string): string {
  const start = markdown.indexOf(`${heading}\n`);
  if (start < 0) throw new Error(`Missing heading: ${heading}`);
  const body = markdown.slice(start + heading.length + 1);
  const end = /\n##[ \t]/.exec(body);
  return end ? body.slice(0, end.index) : body;
}

function tableProblems(text: string, name: string, itemCell: number, cells: number): string[] {
  const problems: string[] = [];
  const lines = text.split('\n');
  const first = lines.findIndex((line) => line.startsWith('|'));
  if (first < 0) return [`${name}: missing table`];
  const table: string[] = [];
  let index = first;
  while (index < lines.length && lines[index]!.startsWith('|')) table.push(lines[index++]!);
  if (index < lines.length && lines[index]!.trim() && !lines[index]!.startsWith('#')) {
    problems.push(`${name}: line ${index + 1} continues a table item onto another line`);
  }
  const split = (line: string) => line.split(/ \| /).map((cell) => cell.replace(/^\| |\ \|$/g, '').trim());
  if (table.length < 2) return [`${name}: table has no header`];
  const items: string[] = [];
  for (const line of table.slice(2)) {
    const row = split(line);
    if (row.length !== cells) {
      problems.push(`${name}: table row has ${row.length} cells, expected ${cells}: ${line}`);
      continue;
    }
    const listed = ticks(row[itemCell]!);
    if (listed.length !== 1) {
      problems.push(`${name}: put exactly one item on its own row, found ${listed.length}: ${line}`);
      continue;
    }
    if (/\s/.test(listed[0]!)) problems.push(`${name}: item wraps or has spaces: ${listed[0]}`);
    items.push(listed[0]!);
  }
  for (let position = 1; position < items.length; position++) {
    if (byName(items[position - 1]!, items[position]!) > 0) {
      problems.push(`${name}: "${items[position]!}" is out of order after "${items[position - 1]!}"`);
    }
  }
  return problems;
}

function bulletProblems(text: string, name: string, labelOf: (line: string) => string | undefined): string[] {
  const problems: string[] = [];
  const lines = text.split('\n');
  const labels: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    if (!line.startsWith('- ')) {
      problems.push(`${name}: line ${index + 1} is not its own one-line bullet: ${line.trim()}`);
      continue;
    }
    const label = labelOf(line);
    if (!label) {
      problems.push(`${name}: line ${index + 1} has no item label: ${line.trim()}`);
      continue;
    }
    labels.push(label);
  }
  for (let position = 1; position < labels.length; position++) {
    if (byName(labels[position - 1]!, labels[position]!) > 0) {
      problems.push(`${name}: "${labels[position]!}" is out of order after "${labels[position - 1]!}"`);
    }
  }
  return problems;
}

const productLabel = (line: string) => /^- (.+?) — /.exec(line)?.[1]?.replace(/[`*]/g, '').trim();
const usageLabel = (line: string) => /^- \*\*(.+?):\*\* /.exec(line)?.[1];

describe('shared docs keep one sorted item per line', () => {
  it('DESIGN.md Inventory has one class per row and one component per row, each sorted by name', () => {
    const design = read('DESIGN.md');
    const inventory = design.slice(design.indexOf('### Inventory'), design.indexOf('\n## Motion'));
    const section = (heading: string) => inventory.slice(inventory.indexOf(`#### ${heading}`)).split(/\n#### /)[0]!;
    expect(design).toContain('### Inventory');
    expect(tableProblems(section('Classes'), 'DESIGN Classes', 1, 4)).toEqual([]);
    expect(tableProblems(section('Components'), 'DESIGN Components', 0, 3)).toEqual([]);
  });

  it('PRODUCT.md What syncs has one sorted field or data kind per bullet and line', () => {
    expect(bulletProblems(sectionBody(read('PRODUCT.md'), '## What syncs'), 'PRODUCT What syncs', productLabel)).toEqual([]);
  });

  it('docs/USAGE.md feature list has one sorted feature per bullet and line', () => {
    expect(bulletProblems(sectionBody(read('docs/USAGE.md'), '## Using it'), 'USAGE Using it', usageLabel)).toEqual([]);
  });

  it('flags an out-of-order item or one that spans several lines', () => {
    const sortedTable = '| A | `.a` | [a](a) | one |\n| B | `.b` | [b](b) | two |\n';
    const header = '| Primitive | Classes | Defined in | Use for |\n| --- | --- | --- | --- |\n';
    expect(tableProblems(header + sortedTable, 'table', 1, 4)).toEqual([]);
    expect(tableProblems(header + '| B | `.b` | [b](b) | two |\n| A | `.a` | [a](a) | one |\n', 'table', 1, 4)).not.toEqual([]);
    expect(tableProblems(header + '| A | `.a` | [a](a) | one |\nwrapped text\n', 'table', 1, 4)).not.toEqual([]);
    expect(tableProblems(header + '| A | `.a` `.b` | [a](a) | one |\n', 'table', 1, 4)).not.toEqual([]);

    expect(bulletProblems('- A — one\n- B — two\n', 'bullets', productLabel)).toEqual([]);
    expect(bulletProblems('- B — two\n- A — one\n', 'bullets', productLabel)).not.toEqual([]);
    expect(bulletProblems('- A — one\n  continued\n- B — two\n', 'bullets', productLabel)).not.toEqual([]);
  });
});
