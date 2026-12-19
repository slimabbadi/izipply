// @vitest-environment node
// The shared Icon set: Lucide's shapes, joined into one path per icon by scripts/lucide-icon-paths.mjs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { iconPathLines, shapeToPath } from '../scripts/lucide-icon-paths.mjs';

describe('icon paths', () => {
  it('match the generator output for the installed Lucide', async () => {
    const source = readFileSync('src/ui/icons.tsx', 'utf8');
    const block = /const PATHS = \{\n([\s\S]*?)\n\} as const;/.exec(source)?.[1];
    expect(block?.split('\n')).toEqual(await iconPathLines());
  });

  it('keeps a shape that starts with a relative move in place when it follows another shape', () => {
    // Lucide's upload arrow: joined as written, the arrowhead would be drawn relative to the end of the stem.
    expect(shapeToPath(['path', { d: 'm17 8-5-5-5 5' }])).toBe('M17 8l-5-5-5 5');
    expect(shapeToPath(['path', { d: 'm9 18 6-6-6-6' }])).toBe('M9 18l6-6-6-6');
    expect(shapeToPath(['path', { d: 'M12 3v12' }])).toBe('M12 3v12');
  });

  it('turns a rounded rect and a circle into closed outlines', () => {
    expect(shapeToPath(['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }]))
      .toBe('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2Z');
    expect(shapeToPath(['circle', { cx: '12', cy: '12', r: '3' }])).toBe('M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0');
  });
});
