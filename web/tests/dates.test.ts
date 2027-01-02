import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { formatCalendarDay } from '@shared/calendar-day';
import { activityDayLabel, ago, agoInline, appliedLabel, clockTime, dayLabel, dayPlus, longDate, replyLabel, shortDate, timeZone } from '@/lib/dates';

const now = new Date('2026-12-11T10:00:00Z');
const daysBefore = (n: number) => new Date(now.getTime() - n * 86_400_000);

it('says how long ago, then gives a date', () => {
  expect(ago(now, now)).toBe('Today');
  expect(ago(daysBefore(1), now)).toBe('Yesterday');
  expect(ago(daysBefore(9), now)).toBe('9 days ago');
  expect(ago(daysBefore(20), now)).toBe('21 Nov');
});

it('keeps the year for dates before this year', () => {
  expect(ago(new Date('2025-11-24T12:00:00Z'), now)).toBe('24 Nov 2025');
});

it('lowercases only the relative words in the middle of a sentence', () => {
  expect(agoInline(daysBefore(1), now)).toBe('yesterday');
  expect(agoInline(daysBefore(9), now)).toBe('9 days ago');
  expect(agoInline(daysBefore(20), now)).toBe('21 Nov');
});

it('reuses module-level formatters instead of constructing an Intl.DateTimeFormat on every call', () => {
  const sample = new Date('2026-12-15T12:00:00Z');
  const expected = {
    short: new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(sample),
    dayAndMonth: new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(new Date('2026-11-24T12:00:00Z')),
    long: new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(sample),
    clock: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(sample),
  };
  const construct = vi.spyOn(Intl, 'DateTimeFormat');
  try {
    for (let index = 0; index < 100; index += 1) {
      expect(shortDate(sample)).toBe(expected.short);
      expect(ago(new Date('2026-11-24T12:00:00Z'), sample)).toBe(expected.dayAndMonth);
      expect(longDate(sample)).toBe(expected.long);
      expect(clockTime(sample)).toBe(expected.clock);
    }
    expect(construct).not.toHaveBeenCalled();
  } finally {
    construct.mockRestore();
  }
});

it('adds calendar days without a time zone shifting them', () => {
  // Across the spring DST jump in Europe/Berlin, 2027-03-28.
  expect(dayPlus('2027-03-25', 3)).toBe('2027-03-28');
  expect(dayPlus('2026-12-11', 7)).toBe('2026-12-18');
  expect(dayPlus('2026-12-11', -3)).toBe('2026-12-08');
});

it('names a stored day for the owner: today, tomorrow, a date, or overdue', () => {
  expect(dayLabel('2026-12-11', now)).toBe('Today');
  expect(dayLabel('2026-12-12', now)).toBe('Tomorrow');
  expect(dayLabel('2026-12-14', now)).toBe('Mon 14 Dec');
  expect(dayLabel('2026-12-10', now)).toBe('Yesterday');
  expect(dayLabel('2026-12-08', now)).toBe('3 days overdue');
  // New Year alone doesn't make a day unclear. The year comes in once the day is far off.
  expect(dayLabel('2027-01-04', now)).toBe('Mon 4 Jan');
  expect(dayLabel('2027-06-08', now)).toBe('Tue 8 Jun');
  expect(dayLabel('2027-06-09', now)).toBe('9 Jun 2027');
  expect(dayLabel('2026-12-31', new Date('2026-01-02T10:00:00Z'))).toBe('Thu 31 Dec');
});

it('keeps a real far-east timestamp and a same-day edit straight', () => {
  // The time zone is read when the date helpers load, so this needs its own process.
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', fileURLToPath(new URL('./fixtures/far-east-days.ts', import.meta.url))],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, TIME_ZONE: 'Pacific/Auckland' },
      encoding: 'utf8',
    },
  );
  expect(run.status, run.stderr).toBe(0);
}, 120_000);

it('shows when a job was applied with its absolute day and relative age', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  expect(appliedLabel(new Date('2026-11-12T10:00:00Z'), now)).toBe('Applied 12 Nov · 4 weeks ago');
  expect(appliedLabel(new Date('2026-12-14T09:00:00Z'), now)).toBe('Applied 14 Dec · today');
  expect(appliedLabel(new Date('2026-12-13T09:00:00Z'), now)).toBe('Applied 13 Dec · yesterday');
  expect(appliedLabel(new Date('2026-12-01T09:00:00Z'), now)).toBe('Applied 1 Dec · 13 days ago');
  expect(appliedLabel(new Date('2025-11-24T12:00:00Z'), now)).toMatch(/^Applied 24 Nov 2025 · \d+ weeks ago$/);
  expect(replyLabel(new Date('2026-12-01T09:00:00Z'), now)).toBe('Last reply 13 days ago');
  expect(replyLabel(new Date('2026-12-14T09:00:00Z'), now)).toBe('Last reply today');
});

it('uses the owner’s day for an application just after midnight in Europe/Berlin', () => {
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', fileURLToPath(new URL('./fixtures/berlin-applied.ts', import.meta.url))],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, TIME_ZONE: 'Europe/Berlin' },
      encoding: 'utf8',
    },
  );
  expect(run.status, run.stderr).toBe(0);
}, 120_000);

it('shows a stored calendar day as itself where the clock is ahead of UTC', () => {
  const previous = process.env.TZ;
  process.env.TZ = 'Pacific/Auckland';
  try {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Pacific/Auckland');
    const options = { day: 'numeric', month: 'long', year: 'numeric' } as const;
    // The job timeline used to format UTC noon in the owner's zone. In Auckland (UTC+13) that is the next morning.
    const old = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'Pacific/Auckland' }).format(new Date('2026-12-12T12:00:00Z'));
    expect(old).toBe('13 December 2026');
    expect(formatCalendarDay('2026-12-12', options)).toBe('12 December 2026');
    expect(formatCalendarDay('2026-01-01', options)).toBe('1 January 2026');
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

it('never calls a finished item overdue', () => {
  expect(activityDayLabel('2026-12-06', false, now)).toBe('5 days overdue');
  expect(activityDayLabel('2026-12-06', true, now)).toBe('due Sun 6 Dec');
});
