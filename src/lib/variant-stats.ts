import type { Application, ResumeVariant, VariantLink } from './types';
import { isTombstone, liveVariants } from './variants';

/** Below this many sent applications a variant shows counts only, never a rate. */
export const VARIANT_SAMPLE_FLOOR = 10;

export const VARIANT_RANGES = [
  { id: '4w', label: '4 weeks', weeks: 4 },
  { id: '12w', label: '12 weeks', weeks: 12 },
  { id: '26w', label: '26 weeks', weeks: 26 },
  { id: 'all', label: 'All', weeks: null },
] as const;

export type VariantRange = (typeof VARIANT_RANGES)[number]['id'];
export const DEFAULT_VARIANT_RANGE: VariantRange = '12w';

export const NO_VARIANT_KEY = '__none__';
export const NO_VARIANT_LABEL = 'No variant recorded';
export const MISSING_VARIANT_KEY = '__missing__';
export const MISSING_VARIANT_LABEL = 'Variant missing';

export interface VariantStatRow {
  key: string;
  variantId?: string;
  label: string;
  /** False for the no-variant bucket, which is shown for completeness and never given a rate. */
  recorded: boolean;
  sent: number;
  heard: number;
  interviewed: number;
  offers: number;
}

export interface VariantStats {
  range: VariantRange;
  rows: VariantStatRow[];
  /** Recorded buckets below the sample floor. */
  tooFew: number;
  /** True when at least one recorded bucket has the floor or more. */
  hasEnough: boolean;
  cohort: number;
}

/**
 * Local calendar bounds for a range: Monday 00:00 of the first week through the end of today, in the
 * device's time zone, matching the web app's Monday-first ranges. `all` has no bounds.
 */
export function variantRangeBounds(range: VariantRange, now = new Date()): { from?: number; to?: number } {
  if (range === 'all') return {};
  const weeks = VARIANT_RANGES.find((option) => option.id === range)?.weeks ?? 12;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = (today.getDay() + 6) % 7;
  return {
    from: new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset - (weeks - 1) * 7).getTime(),
    to: new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime(),
  };
}

const reached = (app: Application, statuses: readonly string[]) =>
  app.history.some((event) => !event.undated && statuses.includes(event.status));

export function variantRate(count: number, total: number): string {
  return `${count} of ${total} · ${Math.round((100 * count) / total)}%`;
}

export function tooFewText(sent: number): string {
  return `Too few to compare — ${sent} of ${VARIANT_SAMPLE_FLOOR} applications`;
}

const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const countWord = (count: number) => WORDS[count] ?? String(count);

export function belowFloorText(variants: number): string {
  return `${countWord(variants)} ${variants === 1 ? 'variant has' : 'variants have'} fewer than ${VARIANT_SAMPLE_FLOOR} applications in this range. Widen the range or keep going.`;
}

/**
 * Outcomes per résumé variant for applications sent inside the selected range. The cohort matches the
 * web app: `appliedAt` inside the range, each job once, heard / interviewed / offers read from the job's
 * status history, so a job rejected today still counts as interviewed. Jobs with no variant link are kept
 * in their own bucket and never graded with a rate.
 */
export function variantStats({
  applications,
  links,
  variants,
  range,
  now = new Date(),
}: {
  applications: readonly Application[];
  links: Record<string, VariantLink>;
  variants: readonly ResumeVariant[];
  range: VariantRange;
  now?: Date;
}): VariantStats {
  const { from, to } = variantRangeBounds(range, now);
  const cohort = applications.filter((app) => app.appliedAt != null
    && (from === undefined || app.appliedAt >= from)
    && (to === undefined || app.appliedAt < to));

  const rows = new Map<string, VariantStatRow>();
  const row = (key: string, label: string, recorded: boolean, variantId?: string): VariantStatRow => {
    const found = rows.get(key);
    if (found) return found;
    const created: VariantStatRow = { key, ...(variantId && { variantId }), label, recorded, sent: 0, heard: 0, interviewed: 0, offers: 0 };
    rows.set(key, created);
    return created;
  };

  // Every live variant is listed, even with no applications in this range, so an empty variant is visible.
  for (const variant of liveVariants([...variants])) {
    row(variant.id, variant.name, true, variant.id);
  }

  for (const app of cohort) {
    const link = links[app.id];
    let target: VariantStatRow;
    if (!link) {
      target = row(NO_VARIANT_KEY, NO_VARIANT_LABEL, false);
    } else {
      const known = variants.find((variant) => variant.id === link.variantId);
      target = known
        ? row(known.id, `${known.name}${isTombstone(known) ? ' (deleted)' : ''}`, true, known.id)
        : row(MISSING_VARIANT_KEY, MISSING_VARIANT_LABEL, true);
    }
    target.sent++;
    if (reached(app, ['interviewing', 'offer', 'rejected'])) target.heard++;
    if (reached(app, ['interviewing', 'offer'])) target.interviewed++;
    if (reached(app, ['offer'])) target.offers++;
  }

  const recorded = [...rows.values()]
    .filter((item) => item.recorded)
    .sort((a, b) => b.sent - a.sent || a.label.localeCompare(b.label));
  const noLink = rows.get(NO_VARIANT_KEY);
  return {
    range,
    rows: noLink ? [...recorded, noLink] : recorded,
    tooFew: recorded.filter((item) => item.sent < VARIANT_SAMPLE_FLOOR).length,
    hasEnough: recorded.some((item) => item.sent >= VARIANT_SAMPLE_FLOOR),
    cohort: cohort.length,
  };
}
