// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** The Latin and Latin-ext faces of Geist Variable, keyed by their woff2 filename. */
function geistFaces(css: string) {
  const faces: Record<string, string> = {};
  for (const match of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = match[1]!;
    if (!/font-family:\s*['"]?Geist Variable['"]?\s*;/.test(body)) continue;
    const file = /geist-(latin(?:-ext)?)-wght-normal\.woff2/.exec(body)?.[1];
    const range = /unicode-range:\s*([^;]+);/.exec(body)?.[1];
    if (file && range) faces[`geist-${file}-wght-normal.woff2`] = range.replace(/\s+/g, '');
  }
  return faces;
}

describe('Geist font faces', () => {
  it('declares the latin and latin-ext faces with the installed package unicode ranges', () => {
    const packageCss = read('node_modules/@fontsource-variable/geist/index.css');
    const tokensCss = read('src/ui/tokens.css');
    const expected = geistFaces(packageCss);
    expect(Object.keys(expected).sort()).toEqual(['geist-latin-ext-wght-normal.woff2', 'geist-latin-wght-normal.woff2']);
    expect(geistFaces(tokensCss)).toEqual(expected);
  });

  it('preloads only the latin face', () => {
    const rootDocument = read('web/app/root-document.tsx');
    expect(rootDocument).toContain('geist-latin-wght-normal.woff2?url');
    expect(rootDocument).not.toContain('geist-latin-ext-wght-normal.woff2?url');
  });
});
