import { readStorage, writeStorage } from '@shared/safe-storage';

export const WEEKLY_CHART_TYPES = ['bars', 'line', 'area', 'table'] as const;
export type WeeklyChartType = (typeof WEEKLY_CHART_TYPES)[number];
export const WEEKLY_CHART_TYPE_LABEL: Record<WeeklyChartType, string> = {
  bars: 'Bars',
  line: 'Line',
  area: 'Area',
  table: 'Table',
};

export const OUTCOME_VIEWS = ['bar', 'donut'] as const;
export type OutcomeView = (typeof OUTCOME_VIEWS)[number];
export const OUTCOME_VIEW_LABEL: Record<OutcomeView, string> = {
  bar: 'Bar',
  donut: 'Donut',
};

/** Kept per browser in local storage, never synced, exported or sent to a server. */
export const WEEKLY_CHART_TYPE_KEY = 'jobfill:analytics-chart';
export const OUTCOME_VIEW_KEY = 'jobfill:analytics-outcomes';

/** A stored value is only trusted when it names one of the choices; anything else reads as the default. */
export function parseWeeklyChartType(raw: unknown): WeeklyChartType {
  return WEEKLY_CHART_TYPES.find((type) => type === raw) ?? 'bars';
}

export function parseOutcomeView(raw: unknown): OutcomeView {
  return OUTCOME_VIEWS.find((view) => view === raw) ?? 'bar';
}

export const readWeeklyChartType = (): WeeklyChartType =>
  parseWeeklyChartType(readStorage('local', WEEKLY_CHART_TYPE_KEY));

/** Says whether the choice stuck, so a blocked storage can be told apart from a saved one. */
export const writeWeeklyChartType = (type: WeeklyChartType): boolean =>
  writeStorage('local', WEEKLY_CHART_TYPE_KEY, type);

export const readOutcomeView = (): OutcomeView =>
  parseOutcomeView(readStorage('local', OUTCOME_VIEW_KEY));

export const writeOutcomeView = (view: OutcomeView): boolean =>
  writeStorage('local', OUTCOME_VIEW_KEY, view);
