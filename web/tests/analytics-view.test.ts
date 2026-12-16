// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStorage, writeStorage } from '@shared/safe-storage';
import {
  OUTCOME_VIEW_KEY, OUTCOME_VIEW_LABEL, OUTCOME_VIEWS, parseOutcomeView, readOutcomeView, writeOutcomeView,
  WEEKLY_CHART_TYPE_KEY, WEEKLY_CHART_TYPE_LABEL, WEEKLY_CHART_TYPES, parseWeeklyChartType, readWeeklyChartType,
  writeWeeklyChartType,
} from '@/lib/analytics-view';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the analytics view choices kept in this browser', () => {
  it('start on bars and the bar, and remember each choice under its own key', () => {
    expect(readWeeklyChartType()).toBe('bars');
    expect(readOutcomeView()).toBe('bar');
    expect(WEEKLY_CHART_TYPES.map((type) => WEEKLY_CHART_TYPE_LABEL[type])).toEqual(['Bars', 'Line', 'Area', 'Table']);
    expect(OUTCOME_VIEWS.map((view) => OUTCOME_VIEW_LABEL[view])).toEqual(['Bar', 'Donut']);

    for (const type of WEEKLY_CHART_TYPES) {
      expect(writeWeeklyChartType(type)).toBe(true);
      expect(readStorage('local', WEEKLY_CHART_TYPE_KEY)).toBe(type);
      expect(readWeeklyChartType()).toBe(type);
      expect(readOutcomeView(), 'the other choice is untouched').toBe('bar');
    }
    for (const view of OUTCOME_VIEWS) {
      expect(writeOutcomeView(view)).toBe(true);
      expect(readStorage('local', OUTCOME_VIEW_KEY)).toBe(view);
      expect(readOutcomeView()).toBe(view);
      expect(readWeeklyChartType(), 'the other choice is untouched').toBe('table');
    }
  });

  it('reads any stored value that is not a known choice as the default', () => {
    const badChart = ['', 'BARS', 'bar', 'bars ', ' bars', 'line\n', '{"type":"line"}', 'null', 'undefined', '__proto__', 'constructor'];
    for (const bad of badChart) {
      writeStorage('local', WEEKLY_CHART_TYPE_KEY, bad);
      expect(readWeeklyChartType(), JSON.stringify(bad)).toBe('bars');
    }
    const badOutcome = ['', 'BAR', 'bars', 'donut ', ' donut', '{"view":"donut"}', 'null', 'undefined', '__proto__', 'constructor'];
    for (const bad of badOutcome) {
      writeStorage('local', OUTCOME_VIEW_KEY, bad);
      expect(readOutcomeView(), JSON.stringify(bad)).toBe('bar');
    }
    for (const bad of [null, undefined, 7, {}, ['line'], true]) {
      expect(parseWeeklyChartType(bad)).toBe('bars');
      expect(parseOutcomeView(bad)).toBe('bar');
    }
  });

  it('reads defaults and refuses writes when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readWeeklyChartType()).toBe('bars');
    expect(readOutcomeView()).toBe('bar');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(writeWeeklyChartType('line')).toBe(false);
    expect(writeOutcomeView('donut')).toBe(false);
  });
});
