import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs from the repository root; `import.meta.url` is not a file URL under the jsdom pool.
const root = process.cwd();

/**
 * The internal symbols that legitimately keep the old name. Everything else that a person reads,
 * in source that renders or speaks to them, must use izipply. Lowercase `jobfill` identifiers
 * (storage keys, `data-jobfill-ui`, the protocol format) are not matched at all.
 */
const ALLOWED = ['createJobfillMcpServer', 'JobfillMcpOptions', 'clickJobfill'];

const SOURCE = ['src', 'web/app', 'web/components', 'web/lib', 'web/mcp', 'e2e'];
const EXTENSIONS = /\.(?:ts|tsx|css|html)$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return EXTENSIONS.test(entry.name) ? [path] : [];
  });
}

describe('the user-visible brand', () => {
  it('says izipply everywhere a person reads it, and never the retired name', () => {
    const files = [
      ...SOURCE.flatMap((dir) => sources(join(root, dir))),
      join(root, 'wxt.config.ts'),
    ];
    // A mistyped path must fail rather than quietly scan nothing.
    expect(files.length).toBeGreaterThan(100);

    const hits: string[] = [];
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        const withoutAllowed = ALLOWED.reduce((text, symbol) => text.replaceAll(symbol, ''), line);
        if (withoutAllowed.includes('Jobfill')) hits.push(`${file.slice(root.length)}:${index + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('keeps the allowlist to internal symbols only', () => {
    for (const symbol of ALLOWED) expect(symbol).toContain('Jobfill');
    expect(/Jobfill/.test('jobfill-backup')).toBe(false);
  });
});
