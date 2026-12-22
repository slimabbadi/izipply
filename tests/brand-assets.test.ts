// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Lockup, Mark } from '../src/ui/brand';

// The approved SVG files, the inline components and the raster icons are copies of one drawing.
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const paths = (markup: string) => [...markup.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]!);
const pngSize = (path: string) => {
  const bytes = readFileSync(join(root, path));
  expect(bytes.subarray(1, 4).toString(), path).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};
const sha256 = (path: string) => createHash('sha256').update(readFileSync(join(root, path))).digest('hex');
const svgFills = (markup: string) => [...markup.matchAll(/fill="(#[0-9a-f]{6})"/gi)].map((match) => match[1]!.toLowerCase());
const cssFills = (markup: string) => [...markup.matchAll(/fill:\s*(#[0-9a-f]{6})/gi)].map((match) => match[1]!.toLowerCase());

/**
 * The digest pins the drawing, not just its dimensions: the retired tally icons are also 16–128px
 * PNGs, so a size check alone passes on a revert. Regenerate the app-icon PNGs from
 * `src/ui/brand/app-icon.svg` at each size (the 128px one draws it at 96px inside 16px of transparent space,
 * which the Chrome Web Store asks for), the favicon from the flat mark at 32px, and the share
 * card from `src/ui/brand/lockup.svg` at 88px height, then update the digest.
 */
const DIGESTS = {
  'public/icon/16.png': '55cc12f4a6c6cf61fc3c9a8de680f71e4183e88aad5362083fccd18c515fe260',
  'public/icon/32.png': 'fe3b1dc1e1173b838189a62b53fdd5270fa8b7e892193a79ef87d49aef6a9e64',
  'public/icon/48.png': '4a47b01aa3e9ba1065061d40d23078c2fac29e56244b435ab1880b07c859906f',
  'public/icon/128.png': 'ee2da7138ee8aeb2bb7d1d1cea5d9a20f79264dbaa463b07ff97c4b097ac4ed0',
  'web/app/icon.png': 'efbf03c72973d7058f74ba3b627323fbe2441970bc471f56ba8091cc88937b57',
  'web/app/apple-icon.png': 'a629488f3ae80e7164cd2edce8b81ce75f05a74f5ac9ed76fd1f017e240f815c',
  'web/public/site/og/lockup.png': '5f6aab5e41f42dc90f0af3a2cc5559ab908e995005db4990bea4bd85a836925c',
  'web/public/icons/icon-192.png': 'e13c28ac363a3f30f744fc8d87a0d451fb3d431c20af5b5f5af4181291b813a1',
  'web/public/icons/icon-512.png': 'f5f0f9d83e11cc9bc44c28ddcf591d94fe70e7585461bcef470c84cfe090fa38',
  'web/public/icons/icon-maskable-512.png': '077c81a9ff3935fe91b7f0ed1f15f6ecc68cb7fed1b5dc10ddbe396e5e3f79f9',
} as const;

const LIGHT_UI_GROUND = '#f6f6f4';
const DARK_CHROME = '#202124';
const LIGHT_CHROME = '#dee1e6';

describe('the Nest brand assets', () => {
  const mark = paths(read('src/ui/brand/mark-mono.svg'));
  const lockup = paths(read('src/ui/brand/lockup.svg'));

  it('draws the inline mark and lockup from the copied SVG files', () => {
    expect(paths(renderToStaticMarkup(createElement(Mark)))).toEqual(mark);
    expect(paths(renderToStaticMarkup(createElement(Lockup)))).toEqual(lockup);
    expect(paths(read('src/ui/brand/lockup-light-ui.svg'))).toEqual(lockup);
    for (const element of [Mark(), Lockup()]) {
      expect(renderToStaticMarkup(element)).toContain('aria-hidden="true"');
    }
  });

  it('uses the flat mark for the favicon, with the light-UI teal on light browser chrome', () => {
    const svg = read('web/app/icon.svg');
    expect(paths(svg)).toEqual(mark);
    expect(cssFills(svg)).toHaveLength(2);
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

  it('ships the phone app icons at their manifest sizes', () => {
    expect(pngSize('web/public/icons/icon-192.png')).toEqual({ width: 192, height: 192 });
    expect(pngSize('web/public/icons/icon-512.png')).toEqual({ width: 512, height: 512 });
    expect(pngSize('web/public/icons/icon-maskable-512.png')).toEqual({ width: 512, height: 512 });
  });

  it('ships the share card lockup at twice its drawn height', () => {
    expect(pngSize('web/public/site/og/lockup.png')).toEqual({ width: 390, height: 88 });
  });

  it('pins the drawn PNGs, not only their sizes', () => {
    for (const [path, digest] of Object.entries(DIGESTS)) {
      expect(sha256(path), path).toBe(digest);
    }
  });

  it('uses the approved Nest fills in every SVG', () => {
    // The contrast test below measures the parsed fills; this also catches a fill changed to a
    // different colour that happens to meet 3:1.
    expect(svgFills(read('src/ui/brand/lockup.svg'))).toEqual(['#56ceb7', '#ececef']);
    expect(svgFills(read('src/ui/brand/lockup-light-ui.svg'))).toEqual(['#177367', '#0e0d12']);
    expect(svgFills(read('src/ui/brand/app-icon.svg'))).toEqual(['#141319', '#258d7b', '#56ceb7', '#b6f9ea']);
    expect(cssFills(read('web/app/icon.svg'))).toEqual(['#56ceb7', '#177367']);
  });

  it('keeps every SVG brand fill at 3:1 or better against its ground', () => {
    const darkLockup = svgFills(read('src/ui/brand/lockup.svg'));
    const lightLockup = svgFills(read('src/ui/brand/lockup-light-ui.svg'));
    const siteCss = read('web/app/(site)/[locale]/site.css');
    const token = /--iz-bg:\s*var\((--[\w-]+)\)/i.exec(siteCss)?.[1];
    const darkUiGround = token
      ? new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i').exec(read('src/ui/tokens.css'))?.[1]
      : /--iz-bg:\s*(#[0-9a-f]{6})/i.exec(siteCss)?.[1];
    expect(darkUiGround).toBeTruthy();
    expect(darkLockup.length).toBeGreaterThan(0);
    for (const fill of darkLockup) expect(contrast(fill, darkUiGround!), `lockup ${fill}`).toBeGreaterThanOrEqual(3);
    for (const fill of lightLockup) expect(contrast(fill, LIGHT_UI_GROUND), `light lockup ${fill}`).toBeGreaterThanOrEqual(3);

    const tile = svgFills(read('src/ui/brand/app-icon.svg'));
    const [tileGround, ...faces] = tile;
    expect(tileGround).toBeTruthy();
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) expect(contrast(face, tileGround!), `app icon ${face}`).toBeGreaterThanOrEqual(3);

    const favicon = read('web/app/icon.svg');
    const base = /path\{fill:(#[0-9a-f]{6})\}/i.exec(favicon)?.[1];
    const light = /prefers-color-scheme:light\)\{path\{fill:(#[0-9a-f]{6})\}/i.exec(favicon)?.[1];
    expect(light).toBeTruthy();
    expect(base).toBe(darkLockup[0]);
    expect(light).toBe(lightLockup[0]);
    expect(contrast(base!, DARK_CHROME)).toBeGreaterThanOrEqual(3);
    expect(contrast(light!, LIGHT_CHROME)).toBeGreaterThanOrEqual(3);
  });
});

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Expected a six digit hex colour, got ${hex}.`);
  return [0, 2, 4].map((i) => parseInt(match[1]!.slice(i, i + 2), 16) / 255) as Rgb;
};
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
