import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
  The public site loads only Geist's Latin subsets. A character outside them (↗, →, ●, ✓, ▷ …) falls back to whatever
  font the machine has, so it looks different on every visitor's system and breaks the visual baseline between the
  Docker image and CI. Icons are lucide-react components and dots are CSS (.ln-dot), never characters.
*/
const SITE = join(__dirname, '../app/(site)/[locale]');
const FILES = ['page.tsx', 'chrome.tsx', 'copy.ts', 'landing-copy.ts', 'landing-demo.tsx', 'landing-widgets.tsx', 'diagrams.tsx'];

/** Geist's `latin` and `latin-ext` unicode-range (@fontsource-variable/geist wght.css). */
const GEIST: [number, number][] = [
  [0x0000, 0x02ff], [0x0304, 0x0304], [0x0308, 0x0308], [0x0329, 0x0329], [0x1d00, 0x1dbf], [0x1e00, 0x1eff],
  [0x2000, 0x206f], [0x20a0, 0x20c0], [0x2113, 0x2113], [0x2122, 0x2122], [0x2191, 0x2191], [0x2193, 0x2193],
  [0x2212, 0x2212], [0x2215, 0x2215], [0x2c60, 0x2c7f], [0xa720, 0xa7ff], [0xfeff, 0xfeff], [0xfffd, 0xfffd],
];
const inGeist = (code: number) => GEIST.some(([from, to]) => code >= from && code <= to);

describe('the public site text', () => {
  it('uses only characters the loaded Geist subsets draw', () => {
    const outside = FILES.flatMap((file) =>
      readFileSync(join(SITE, file), 'utf8').split('\n').flatMap((line, i) =>
        [...line].filter((char) => !inGeist(char.codePointAt(0)!)).map((char) => `${file}:${i + 1} ${char} U+${char.codePointAt(0)!.toString(16).toUpperCase()}`)));
    expect(outside).toEqual([]);
  });
});
