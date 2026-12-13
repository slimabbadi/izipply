import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The colours the app draws come from src/ui/tokens.css, so a token edit that drops text or a control
// edge below WCAG contrast fails here instead of in a review of the screen.
const css = readFileSync('src/ui/tokens.css', 'utf8');

type Rgb = [number, number, number];

function token(name: string): { rgb: Rgb; alpha: number } {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
  if (!value) throw new Error(`--${name} is not defined in tokens.css`);
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) return { rgb: [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb, alpha: 1 };
  const fn = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value);
  if (fn) return { rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: Number(fn[4]) };
  if (value === '#fff') return { rgb: [255, 255, 255], alpha: 1 };
  throw new Error(`--${name}: ${value} is not a hex or rgb() colour`);
}

/** The colour as it lands on a ground, so a translucent border is measured as drawn. */
function over(name: string, ground: Rgb): Rgb {
  const { rgb, alpha } = token(name);
  return rgb.map((channel, i) => channel * alpha + ground[i]! * (1 - alpha)) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const grounds = ['bg', 'bg-raised', 'bg-hover', 'bg-active'] as const;

describe('token contrast', () => {
  it.each(['text', 'text-2', 'text-3'])('--%s reads at 4.5:1 on every ground', (text) => {
    for (const ground of grounds) {
      expect(ratio(over(text, token(ground).rgb), token(ground).rgb), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['accent-text', 'danger', 'attention'])('--%s reads at 4.5:1 on raised graphite', (text) => {
    expect(ratio(token(text).rgb, token('bg-raised').rgb)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['--line-control', '--line-control-hover'])('%s edge is 3:1 against the grounds a control sits on (WCAG 1.4.11)', (line) => {
    for (const ground of ['bg-input', 'bg', 'bg-raised'] as const) {
      const behind = token(ground).rgb;
      expect(ratio(over(line.slice(2), behind), behind), `${line} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps hover stronger than rest on a control edge', () => {
    const ground = token('bg-input').rgb;
    expect(ratio(over('line-control-hover', ground), ground)).toBeGreaterThan(ratio(over('line-control', ground), ground));
  });
});
