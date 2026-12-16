// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { areaPath, DONUT_GAP, DONUT_MIN_SHARE, donutArcs, linePath, ticks } from '@/lib/analytics-chart';

describe('weekly chart geometry', () => {
  it('builds whole-number ticks from zero up to or above the tallest value', () => {
    expect(ticks(0)).toEqual([0, 1]);
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(5)).toEqual([0, 2, 4, 6]);
    expect(ticks(20)).toEqual([0, 5, 10, 15, 20]);
  });

  it('draws straight line segments between weekly points and none for a single point', () => {
    expect(linePath([])).toBe('');
    expect(linePath([{ x: 10, y: 50 }])).toBe('');
    expect(linePath([{ x: 10, y: 50 }, { x: 30, y: 20 }, { x: 50, y: 40 }])).toBe('M10 50L30 20L50 40');
  });

  it('closes an area straight to the baseline, and turns one week into a visible peak', () => {
    expect(areaPath([], 100)).toBe('');
    expect(areaPath([{ x: 10, y: 50 }], 100)).toBe('');
    expect(areaPath([{ x: 10, y: 50 }], 100, 12)).toBe('M-2 100L10 50L22 100Z');
    expect(areaPath([{ x: 10, y: 50 }, { x: 30, y: 20 }, { x: 50, y: 40 }], 100))
      .toBe('M10 100L10 50L30 20L50 40L50 100Z');
  });
});

describe('donut arcs', () => {
  it('returns no arcs for no slices, all-zero slices or unusable values', () => {
    expect(donutArcs([])).toEqual([]);
    expect(donutArcs([{ key: 'offer', value: 0 }, { key: 'waiting', value: 0 }])).toEqual([]);
    expect(donutArcs([
      { key: 'offer', value: -1 },
      { key: 'waiting', value: Number.NaN },
      { key: 'rejected', value: Number.POSITIVE_INFINITY },
    ])).toEqual([]);
  });

  it('draws a single 100% slice as the whole ring, even beside zero slices', () => {
    expect(donutArcs([{ key: 'offer', value: 3 }, { key: 'waiting', value: 0 }])).toEqual([
      { key: 'offer', value: 3, share: 100, start: 0, length: 100, full: true },
    ]);
  });

  it('spaces multiple slices around the ring with a gap and shares summing to 100', () => {
    const arcs = donutArcs([
      { key: 'offer', value: 1 },
      { key: 'interviewing', value: 1 },
      { key: 'rejected', value: 2 },
    ]);
    expect(arcs.map((arc) => arc.key)).toEqual(['offer', 'interviewing', 'rejected']);
    expect(arcs.every((arc) => !arc.full)).toBe(true);
    expect(arcs.reduce((sum, arc) => sum + arc.share, 0)).toBeCloseTo(100, 10);
    expect(arcs[0]!.start).toBeCloseTo(DONUT_GAP / 2, 10);
    for (const arc of arcs) {
      expect(arc.share).toBeGreaterThan(0);
      expect(arc.length).toBeGreaterThan(0);
      expect(arc.start).toBeGreaterThanOrEqual(0);
      expect(arc.start + arc.length).toBeLessThanOrEqual(100);
    }
    expect(arcs[0]!.start + arcs[0]!.length).toBeLessThan(arcs[1]!.start);
  });

  it('keeps a tiny real slice visible without letting it vanish or break the ring', () => {
    const arcs = donutArcs([
      { key: 'offer', value: 999 },
      { key: 'rejected', value: 1 },
    ]);
    const tiny = arcs.find((arc) => arc.key === 'rejected')!;
    expect(tiny.share).toBeGreaterThan(DONUT_MIN_SHARE * 0.9);
    expect(tiny.length).toBeGreaterThan(0.5);
    expect(arcs.reduce((sum, arc) => sum + arc.share, 0)).toBeCloseTo(100, 10);
    // A handful of tiny slices all still have drawable lengths.
    const many = donutArcs([
      { key: 'a', value: 10000 },
      { key: 'b', value: 1 },
      { key: 'c', value: 1 },
      { key: 'd', value: 1 },
      { key: 'e', value: 1 },
    ]);
    for (const arc of many) {
      expect(Number.isFinite(arc.start)).toBe(true);
      expect(Number.isFinite(arc.length)).toBe(true);
      expect(arc.length).toBeGreaterThan(0);
    }
  });
});
