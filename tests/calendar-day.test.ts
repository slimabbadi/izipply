import { describe, expect, it } from 'vitest';
import { dayInstant } from '../src/lib/calendar-day';

// No test covered src/lib/calendar-day.ts. These run in the test runner's zone, as the extension runs in the browser's.
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('dayInstant', () => {
  it('stores now for today before local noon, so the applied entry never sorts after a change made this morning', () => {
    const morning = at(2026, 12, 17, 8, 4);
    expect(dayInstant('2026-12-17', morning)).toBe(morning);
  });

  it('stores local noon for today after noon', () => {
    expect(dayInstant('2026-12-17', at(2026, 12, 17, 20, 44))).toBe(at(2026, 12, 17, 12));
  });

  it('stores local noon for an earlier day', () => {
    expect(dayInstant('2026-12-10', at(2026, 12, 17, 8))).toBe(at(2026, 12, 10, 12));
  });

  it('keeps a future day at its noon instead of clamping it to now', () => {
    expect(dayInstant('2026-12-20', at(2026, 12, 17, 8))).toBe(at(2026, 12, 20, 12));
  });
});
