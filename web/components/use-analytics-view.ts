'use client';

import { useSyncExternalStore } from 'react';
import {
  readOutcomeView, readWeeklyChartType, writeOutcomeView, writeWeeklyChartType,
} from '@/lib/analytics-view';
import type { OutcomeView, WeeklyChartType } from '@/lib/analytics-view';

const chartListeners = new Set<() => void>();
const outcomeListeners = new Set<() => void>();
/** The choice when storage is blocked, so the picker still works until the page closes. */
let unsavedChart: WeeklyChartType | null = null;
let unsavedOutcome: OutcomeView | null = null;

function subscribeChart(listener: () => void) {
  chartListeners.add(listener);
  const fromOtherTab = () => {
    unsavedChart = null;
    listener();
  };
  window.addEventListener('storage', fromOtherTab);
  return () => {
    chartListeners.delete(listener);
    window.removeEventListener('storage', fromOtherTab);
  };
}

function subscribeOutcome(listener: () => void) {
  outcomeListeners.add(listener);
  const fromOtherTab = () => {
    unsavedOutcome = null;
    listener();
  };
  window.addEventListener('storage', fromOtherTab);
  return () => {
    outcomeListeners.delete(listener);
    window.removeEventListener('storage', fromOtherTab);
  };
}

/**
 * How the weekly activity is drawn, kept in this browser's storage and never sent anywhere. The
 * server and the first client render draw the bars, then the saved choice takes over.
 */
export function useWeeklyChartType(): { type: WeeklyChartType; setType: (type: WeeklyChartType) => void } {
  const type = useSyncExternalStore<WeeklyChartType>(
    subscribeChart,
    () => unsavedChart ?? readWeeklyChartType(),
    () => 'bars',
  );
  const setType = (next: WeeklyChartType) => {
    unsavedChart = writeWeeklyChartType(next) ? null : next;
    for (const listener of chartListeners) listener();
  };
  return { type, setType };
}

/**
 * How "Where they stand now" is drawn, kept per browser like the weekly chart type. The server and
 * the first client render draw the bar, then the saved choice takes over.
 */
export function useOutcomeView(): { view: OutcomeView; setView: (view: OutcomeView) => void } {
  const view = useSyncExternalStore<OutcomeView>(
    subscribeOutcome,
    () => unsavedOutcome ?? readOutcomeView(),
    () => 'bar',
  );
  const setView = (next: OutcomeView) => {
    unsavedOutcome = writeOutcomeView(next) ? null : next;
    for (const listener of outcomeListeners) listener();
  };
  return { view, setView };
}
