// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applicationStreak, daysAgo, relativeDay, streakText } from '../src/lib/dates';

const app = (at: number, over: { status?: 'saved' | 'filled' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn'; deletedAt?: number } = {}) => ({
  status: over.status ?? ('applied' as const),
  appliedAt: at,
  ...(over.deletedAt === undefined ? {} : { deletedAt: over.deletedAt }),
});
const local = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour).getTime();

describe('extension application streak', () => {
  it('is empty with no applications, and says nothing', () => {
    const now = new Date(local(2026, 12, 16));
    expect(applicationStreak([], now)).toEqual({ days: 0, extendedToday: false });
    expect(streakText(applicationStreak([], now))).toBe('');
  });

  it('counts today only as one day', () => {
    const now = new Date(local(2026, 12, 16));
    // Unsent statuses and future dates do not count.
    const apps = [
      app(local(2026, 12, 16, 9)),
      app(local(2026, 12, 16, 9), { status: 'saved' }),
      app(local(2026, 12, 16, 9), { status: 'filled' }),
      app(local(2026, 12, 17)),
    ];
    const streak = applicationStreak(apps, now);
    expect(streak).toEqual({ days: 1, extendedToday: true });
    expect(streakText(streak)).toBe('1 day in a row');
  });

  it('stops at a gap', () => {
    const now = new Date(local(2026, 12, 16));
    const apps = [
      app(local(2026, 12, 16)),
      app(local(2026, 12, 15)),
      app(local(2026, 12, 13)),
      app(local(2026, 12, 12)),
      app(local(2026, 12, 11)),
    ];
    expect(applicationStreak(apps, now)).toEqual({ days: 2, extendedToday: true });
  });

  it('counts up to yesterday before today has an application', () => {
    const now = new Date(local(2026, 12, 16, 8));
    const apps = [
      app(local(2026, 12, 15)),
      app(local(2026, 12, 14)),
      app(local(2026, 12, 13)),
      app(local(2026, 12, 12)),
    ];
    const streak = applicationStreak(apps, now);
    expect(streak).toEqual({ days: 4, extendedToday: false });
    expect(streakText(streak)).toBe('4 days, send one today to keep it');
  });

  it('ignores deleted jobs', () => {
    const now = new Date(local(2026, 12, 16));
    const apps = [app(local(2026, 12, 16)), app(local(2026, 12, 15), { deletedAt: 5 })];
    expect(applicationStreak(apps, now)).toEqual({ days: 1, extendedToday: true });
  });

  it('counts calendar days across the 23 hour day when the clocks change', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      const now = new Date(2027, 2, 29, 9).getTime();
      expect(daysAgo(new Date(2027, 2, 27, 12).getTime(), now)).toBe('2 days ago');
      expect(relativeDay(new Date(2027, 2, 27, 12).getTime(), now)).toBe('2 days ago');
      expect(daysAgo(new Date(2027, 2, 28, 12).getTime(), now)).toBe('yesterday');
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it('counts consecutive days across a daylight-saving change', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      const now = new Date(2027, 2, 29, 9);
      const apps = [
        app(new Date(2027, 2, 26, 23, 30).getTime()),
        app(new Date(2027, 2, 27, 23, 30).getTime()),
        app(new Date(2027, 2, 28, 0, 30).getTime()),
        app(new Date(2027, 2, 28, 23, 30).getTime()),
        app(new Date(2027, 2, 29, 0, 30).getTime()),
      ];
      expect(applicationStreak(apps, now)).toEqual({ days: 4, extendedToday: true });
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});
