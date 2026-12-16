/** Whole-number ticks from zero to a clean number at or above the tallest value. */
export function ticks(max: number): number[] {
  const rough = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= rough) ?? 10 * magnitude;
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}

export interface PlotPoint {
  x: number;
  y: number;
}

/** Straight segments between weekly points; a single point draws no line (its marker marks it). */
export function linePath(points: readonly PlotPoint[]): string {
  if (points.length < 2) return '';
  return points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join('');
}

/**
 * The area under a series, down to the baseline, with straight edges. One week becomes a narrow
 * peak around its point so an area chart of a single week still reads as an area.
 */
export function areaPath(points: readonly PlotPoint[], baseline: number, singleSpread = 0): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    if (singleSpread <= 0) return '';
    const [{ x, y }] = points;
    return `M${x - singleSpread} ${baseline}L${x} ${y}L${x + singleSpread} ${baseline}Z`;
  }
  const first = points[0]!;
  const rest = points.slice(1).map((point) => `L${point.x} ${point.y}`).join('');
  return `M${first.x} ${baseline}L${first.x} ${first.y}${rest}L${points[points.length - 1]!.x} ${baseline}Z`;
}

export interface DonutSlice {
  key: string;
  value: number;
}

export interface DonutArc extends DonutSlice {
  /** Allocated share of the ring, 0..100. Positive slices sum to 100. */
  share: number;
  /** Where the drawn arc starts, 0..100 clockwise from the top. */
  start: number;
  /** Length of the drawn dash, 0..100, with the slice gap removed. */
  length: number;
  /** A single positive slice fills the whole ring. */
  full: boolean;
}

/** A real but tiny slice still gets a visible arc, and slices are separated by a small gap. */
export const DONUT_MIN_SHARE = 2;
export const DONUT_GAP = 0.8;

/**
 * Turns outcome counts into ring arcs. Zero total yields no arcs; a single positive slice fills
 * the ring; tiny slices are lifted to a visible minimum and all positive shares are rescaled to 100.
 */
export function donutArcs(slices: readonly DonutSlice[]): DonutArc[] {
  const positive = slices.filter((slice) => Number.isFinite(slice.value) && slice.value > 0);
  const total = positive.reduce((sum, slice) => sum + slice.value, 0);
  if (!(total > 0)) return [];
  if (positive.length === 1) {
    const slice = positive[0]!;
    return [{ key: slice.key, value: slice.value, share: 100, start: 0, length: 100, full: true }];
  }
  const lifted = positive.map((slice) => Math.max((slice.value / total) * 100, DONUT_MIN_SHARE));
  const sum = lifted.reduce((left, right) => left + right, 0);
  let cursor = 0;
  return positive.map((slice, index) => {
    const share = (lifted[index]! / sum) * 100;
    const start = cursor + DONUT_GAP / 2;
    cursor += share;
    return {
      key: slice.key,
      value: slice.value,
      share,
      start,
      length: Math.max(0.5, share - DONUT_GAP),
      full: false,
    };
  });
}
