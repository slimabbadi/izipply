import { expect, it } from 'vitest';
import {
  belowFloorText, DEFAULT_VARIANT_RANGE, NO_VARIANT_KEY, NO_VARIANT_LABEL, tooFewText, VARIANT_RANGES,
  VARIANT_SAMPLE_FLOOR, variantRangeBounds, variantRate, variantStats,
} from '../src/lib/variant-stats';
import type { Application, ResumeVariant, VariantLink } from '../src/lib/types';

const variant = (over: Partial<ResumeVariant> = {}): ResumeVariant => ({
  id: crypto.randomUUID(), name: 'Backend, English', fileName: 'cv-en.pdf', type: 'application/pdf',
  size: 1000, createdAt: 1, updatedAt: 1, ...over,
});

const link = (variantId: string, at: number, over: Partial<VariantLink> = {}): VariantLink => ({
  variantId, at, source: 'chosen', corrections: [], ...over,
});

const app = (id: string, appliedAt: number | undefined, history: Application['history'] = []): Application => ({
  id, company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '', status: 'applied',
  ...(appliedAt !== undefined && { appliedAt }), createdAt: 1, updatedAt: 1, notes: '', history,
});

const now = new Date(2026, 11, 16, 12, 0, 0);

it('starts each fixed range on a Monday and ends after today, in the device time zone', () => {
  expect(DEFAULT_VARIANT_RANGE).toBe('12w');
  expect(VARIANT_RANGES.map((option) => option.label)).toEqual(['4 weeks', '12 weeks', '26 weeks', 'All']);
  expect(variantRangeBounds('all', now)).toEqual({});
  const four = variantRangeBounds('4w', now);
  const twelve = variantRangeBounds('12w', now);
  expect(new Date(four.from!).getDay()).toBe(1);
  expect(new Date(four.from!).getHours()).toBe(0);
  expect(new Date(twelve.from!).getDay()).toBe(1);
  expect(twelve.to! - four.to!).toBe(0);
  // Twelve weeks begins eight weeks before four weeks does.
  expect(twelve.from!).toBeLessThan(four.from!);
  expect(new Date(four.from!).getTime() - new Date(twelve.from!).getTime())
    .toBeGreaterThanOrEqual(8 * 7 * 86_400_000);
});

it('groups outcomes by the latest link, once per job, from status history', () => {
  const backend = variant({ name: 'Backend' });
  const frontend = variant({ name: 'Frontend' });
  const at = new Date(2026, 11, 15, 9).getTime();
  const apps = [
    app('a', at, [{ status: 'applied', at }, { status: 'interviewing', at: at + 1 }, { status: 'rejected', at: at + 2 }]),
    app('b', at, [{ status: 'applied', at }, { status: 'offer', at: at + 1 }]),
    app('c', at, [{ status: 'applied', at }]),
    app('d', at, [{ status: 'applied', at }, { status: 'rejected', at: at + 1 }]),
    app('e', at, [{ status: 'applied', at }, { status: 'offer', at: at + 1 }]),
    app('saved', undefined, [{ status: 'saved', at }]),
  ];
  const result = variantStats({
    applications: apps, variants: [backend, frontend],
    links: {
      a: link(backend.id, 1), b: link(backend.id, 2), c: link(backend.id, 3),
      d: link(frontend.id, 4),
    },
    range: '4w', now,
  });
  expect(result.cohort).toBe(5);
  expect(result.rows).toEqual([
    {
      key: backend.id, variantId: backend.id, label: 'Backend', recorded: true,
      sent: 3, heard: 2, interviewed: 2, offers: 1,
    },
    {
      key: frontend.id, variantId: frontend.id, label: 'Frontend', recorded: true,
      sent: 1, heard: 1, interviewed: 0, offers: 0,
    },
    {
      key: NO_VARIANT_KEY, label: NO_VARIANT_LABEL, recorded: false,
      sent: 1, heard: 1, interviewed: 1, offers: 1,
    },
  ]);
  expect(result.tooFew).toBe(2);
  expect(result.hasEnough).toBe(false);
});

it('counts a status with no date as reached: heard, interviewed and offers', () => {
  const backend = variant({ name: 'Backend' });
  const at = new Date(2026, 11, 15, 9).getTime();
  const apps = [
    app('undated-rejected', at, [{ status: 'applied', at }, { status: 'rejected', at: at + 1, undated: true }]),
    app('undated-interview', at, [
      { status: 'applied', at },
      { status: 'interviewing', at: at + 1, undated: true },
      { status: 'offer', at: at + 2 },
    ]),
    app('dated-rejected', at, [{ status: 'applied', at }, { status: 'rejected', at: at + 1 }]),
  ];
  const result = variantStats({
    applications: apps,
    variants: [backend],
    links: {
      'undated-rejected': link(backend.id, 1),
      'undated-interview': link(backend.id, 2),
      'dated-rejected': link(backend.id, 3),
    },
    range: '4w', now,
  });
  expect(result.rows[0]).toEqual({
    key: backend.id, variantId: backend.id, label: 'Backend', recorded: true,
    sent: 3, heard: 3, interviewed: 1, offers: 1,
  });
});

it('keeps the no-link bucket and never grades it with a rate', () => {
  const backend = variant({ name: 'Backend' });
  const at = new Date(2026, 11, 15, 9).getTime();
  const apps = Array.from({ length: 12 }, (_, index) => app(`no-${index}`, at, [{ status: 'applied', at }]));
  const links = Object.fromEntries(apps.map((item) => [item.id, link(backend.id, 1)]));
  const result = variantStats({
    applications: [...apps, app('unlinked', at, [{ status: 'applied', at }, { status: 'rejected', at: at + 1 }])],
    variants: [backend], links, range: '4w', now,
  });
  const noVariant = result.rows.find((item) => item.key === NO_VARIANT_KEY);
  expect(noVariant).toEqual({
    key: NO_VARIANT_KEY, label: NO_VARIANT_LABEL, recorded: false, sent: 1, heard: 1, interviewed: 0, offers: 0,
  });
  expect(result.hasEnough).toBe(true);
  expect(result.tooFew).toBe(0);
});

it('needs ten sent applications before a variant gets a rate', () => {
  const backend = variant({ name: 'Backend' });
  const at = new Date(2026, 11, 15, 9).getTime();
  const links: Record<string, VariantLink> = {};
  const apps = Array.from({ length: VARIANT_SAMPLE_FLOOR - 1 }, (_, index) => {
    const item = app(`job-${index}`, at, [{ status: 'applied', at }]);
    links[item.id] = link(backend.id, 1);
    return item;
  });
  expect(variantStats({ applications: apps, variants: [backend], links, range: '4w', now }))
    .toMatchObject({ tooFew: 1, hasEnough: false });
  expect(tooFewText(7)).toBe('Too few to compare — 7 of 10 applications');
  expect(belowFloorText(1)).toBe('One variant has fewer than 10 applications in this range. Widen the range or keep going.');
  expect(belowFloorText(4)).toBe('Four variants have fewer than 10 applications in this range. Widen the range or keep going.');
  expect(variantRate(5, 14)).toBe('5 of 14 · 36%');

  const tenth = app('job-10', at, [{ status: 'applied', at }]);
  links[tenth.id] = link(backend.id, 1);
  expect(variantStats({ applications: [...apps, tenth], variants: [backend], links, range: '4w', now }))
    .toMatchObject({ tooFew: 0, hasEnough: true });
});

it('keeps only applications sent inside the range, at its exact edges', () => {
  const backend = variant();
  const { from, to } = variantRangeBounds('4w', now);
  const make = (id: string, appliedAt: number | undefined) =>
    app(id, appliedAt, appliedAt === undefined ? [] : [{ status: 'applied', at: appliedAt }]);
  const items = [
    make('before', from! - 1),
    make('first', from!),
    make('last', to! - 1),
    make('after', to!),
    make('unsent', undefined),
  ];
  const links = Object.fromEntries(items.map((item) => [item.id, link(backend.id, 1)]));
  const accurate = variantStats({ applications: items, variants: [backend], links, range: '4w', now });
  expect(accurate.cohort).toBe(2);
  expect(accurate.rows[0]).toMatchObject({ sent: 2 });

  const all = variantStats({ applications: items, variants: [backend], links, range: 'all', now });
  expect(all.cohort).toBe(4);
});

it('labels deleted and missing variants and shows a live variant with no applications', () => {
  const live = variant({ name: 'Live' });
  const deleted = variant({ name: 'Old CV', deletedAt: 50 });
  const at = new Date(2026, 11, 15, 9).getTime();
  const apps = [
    app('a', at, [{ status: 'applied', at }]),
    app('b', at, [{ status: 'applied', at }]),
  ];
  const result = variantStats({
    applications: apps,
    variants: [live, deleted],
    links: { a: link(deleted.id, 1), b: link('no-such-variant', 2) },
    range: '4w', now,
  });
  expect(result.rows.map((item) => [item.label, item.sent, item.recorded])).toEqual([
    ['Old CV (deleted)', 1, true],
    ['Variant missing', 1, true],
    ['Live', 0, true],
  ]);
});
