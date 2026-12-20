import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

it('reuses cached formatters per zone and keeps the cache bounded', async () => {
  vi.resetModules();
  const construct = vi.spyOn(Intl, 'DateTimeFormat');
  const { dayTimeIn, zonedMoment } = await import('@/lib/zone');
  const at = new Date('2026-12-15T13:30:00Z');

  expect(zonedMoment('2026-12-15', '14:30', 'Europe/Berlin')!.toISOString()).toBe('2026-12-15T13:30:00.000Z');
  // zonedMoment asks wallParts three times; one cached formatter serves all three.
  expect(construct).toHaveBeenCalledTimes(1);
  expect(dayTimeIn(at, 'Europe/Berlin')).toEqual({ day: '2026-12-15', time: '14:30' });
  expect(construct).toHaveBeenCalledTimes(1);

  expect(dayTimeIn(at, 'America/New_York')).toEqual({ day: '2026-12-15', time: '08:30' });
  expect(construct).toHaveBeenCalledTimes(2);
  expect(dayTimeIn(at, 'Europe/Berlin')).toEqual({ day: '2026-12-15', time: '14:30' });
  expect(construct).toHaveBeenCalledTimes(2);

  const zones = Intl.supportedValuesOf('timeZone')
    .filter((zone) => zone !== 'Europe/Berlin' && zone !== 'America/New_York')
    .slice(0, 64);
  for (const zone of zones) dayTimeIn(at, zone);
  expect(construct).toHaveBeenCalledTimes(2 + zones.length);
  // Filling the cache evicts the oldest zone, so formatting it again constructs one fresh instance.
  expect(dayTimeIn(at, 'Europe/Berlin')).toEqual({ day: '2026-12-15', time: '14:30' });
  expect(construct).toHaveBeenCalledTimes(3 + zones.length);
});
