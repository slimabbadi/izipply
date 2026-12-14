// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Lockup, Mark, Wordmark } from '../src/ui/brand';

// The approved SVG files, the inline components and the raster icons are copies of one drawing.
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const paths = (markup: string) => [...markup.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]!);
const pngSize = (path: string) => {
  const bytes = readFileSync(join(root, path));
  expect(bytes.subarray(1, 4).toString(), path).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

describe('the Nest brand assets', () => {
  const mark = paths(read('src/ui/brand/mark-mono.svg'));
  const wordmark = paths(read('src/ui/brand/wordmark-mono.svg'));
  const lockup = paths(read('src/ui/brand/lockup.svg'));

  it('draws the inline mark, wordmark and lockup from the copied SVG files', () => {
    expect(paths(renderToStaticMarkup(createElement(Mark)))).toEqual(mark);
    expect(paths(renderToStaticMarkup(createElement(Wordmark)))).toEqual(wordmark);
    expect(paths(renderToStaticMarkup(createElement(Lockup)))).toEqual(lockup);
    expect(paths(read('src/ui/brand/lockup-light-ui.svg'))).toEqual(lockup);
    for (const element of [Mark(), Wordmark(), Lockup()]) {
      expect(renderToStaticMarkup(element)).toContain('aria-hidden="true"');
    }
  });

  it('uses the flat mark for the favicon, with the light-UI teal on light browser chrome', () => {
    const svg = read('web/app/icon.svg');
    expect(paths(svg)).toEqual(mark);
    expect(svg).toContain('fill:#56ceb7');
    expect(svg).toContain('#177367');
    expect(svg).toContain('prefers-color-scheme:light');
  });

  it('leads the README with the light/dark lockup picture', () => {
    const readme = read('README.md');
    expect(readme.startsWith('<h1>')).toBe(true);
    expect(readme).toContain('<source media="(prefers-color-scheme: dark)" srcset="src/ui/brand/lockup.svg">');
    expect(readme).toContain('<img src="src/ui/brand/lockup-light-ui.svg" alt="izipply"');
  });

  it('keeps the app-icon tile as the source of the raster icon set', () => {
    const tile = read('src/ui/brand/app-icon.svg');
    expect(paths(tile)).toContainEqual(expect.stringContaining('M19 8H30A26 26 0 0 0 56 34V45'));
    expect(paths(tile)).toContainEqual(expect.stringContaining('M37 8H45A11 11 0 0 1 56 19V27A19 19 0 0 1 37 8Z'));
    expect(tile).toContain('fill="#141319"');
  });

  it('ships the app-icon tile at every icon size', () => {
    for (const size of [16, 32, 48, 128]) {
      expect(pngSize(`public/icon/${size}.png`), `${size}px`).toEqual({ width: size, height: size });
    }
    expect(pngSize('web/app/icon.png')).toEqual({ width: 32, height: 32 });
    expect(pngSize('web/app/apple-icon.png')).toEqual({ width: 180, height: 180 });
  });

  it('ships the share card lockup at twice its drawn height', () => {
    expect(pngSize('web/public/site/og/lockup.png')).toEqual({ width: 390, height: 88 });
  });

  it('keeps every mark at 3:1 or better against its ground', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)!;
      return (hi! + 0.05) / (lo! + 0.05);
    };

    // The public lockups, the faceted tile's deepest face, and the favicon on dark and light chrome.
    expect(contrast('#56ceb7', '#0e0d12')).toBeGreaterThanOrEqual(3);
    expect(contrast('#177367', '#f6f6f4')).toBeGreaterThanOrEqual(3);
    expect(contrast('#258d7b', '#141319')).toBeGreaterThanOrEqual(3);
    expect(contrast('#56ceb7', '#202124')).toBeGreaterThanOrEqual(3);
    expect(contrast('#177367', '#dee1e6')).toBeGreaterThanOrEqual(3);
  });
});
