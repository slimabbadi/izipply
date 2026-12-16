import { formatCalendarDay } from '@shared/calendar-day';
import { csvTable } from '@shared/csv';
import type { Status } from '@shared/types';
import { isCalendarDay } from './calendar-view';
import type { EffortKind } from './effort-kind';

/** Pure rules for the proof of efforts page: URL range, sheet words and CSV. Safe in the browser. */
export const EFFORT_LANGUAGES = ['de', 'en'] as const;
export type EffortLanguage = (typeof EFFORT_LANGUAGES)[number];
export const DEFAULT_EFFORT_LANGUAGE: EffortLanguage = 'de';

export interface EffortRange {
  from: string;
  to: string;
}

export interface EffortParams extends EffortRange {
  lang: EffortLanguage;
  /** `YYYY-MM` when the range is one whole month; empty otherwise. */
  month: string;
}

/** One row before language is applied: a job from the board or one of the owner's own entries. */
export interface EffortJobRow {
  type: 'job';
  id: string;
  day: string;
  employer: string;
  position: string;
  place: string;
  source: string;
  status: Status;
}

export interface EffortEntryRow {
  type: 'entry';
  id: string;
  day: string;
  employer: string;
  position: string;
  kind: EffortKind;
  result: string;
}

export type EffortSourceRow = EffortJobRow | EffortEntryRow;

export interface EffortEntryValue {
  id: string;
  day: string;
  employer: string;
  position: string;
  kind: EffortKind;
  result: string;
}

/** One row of the sheet, with the words for the chosen language already applied. */
export interface EffortDisplayRow {
  key: string;
  day: string;
  date: string;
  employer: string;
  position: string;
  place: string;
  how: string;
  result: string;
  jobId?: string;
  entryId?: string;
  entry?: EffortEntryValue;
}

interface EffortSheetText {
  sheetTitle: string;
  name: string;
  period: string;
  total: string;
  columns: { day: string; employer: string; position: string; place: string; how: string; result: string };
  kinds: Record<EffortKind, string>;
  results: Record<Status, string>;
  direct: string;
}

const TEXTS: Record<EffortLanguage, EffortSheetText> = {
  de: {
    sheetTitle: 'Eigenbemühungen',
    name: 'Name',
    period: 'Zeitraum',
    total: 'Gesamt',
    columns: { day: 'Datum', employer: 'Arbeitgeber', position: 'Stelle', place: 'Ort', how: 'Kontakt', result: 'Ergebnis' },
    kinds: {
      application: 'Bewerbung',
      call: 'Telefonat',
      fair: 'Jobmesse',
      agency: 'Agentur',
      unsolicited: 'Initiativbewerbung',
      other: 'Sonstiges',
    },
    results: {
      saved: 'Offen',
      filled: 'Offen',
      applied: 'Offen',
      interviewing: 'Vorstellungsgespräch',
      offer: 'Zusage',
      rejected: 'Absage',
      withdrawn: 'Zurückgezogen',
    },
    direct: 'Direkt / Sonstiges',
  },
  en: {
    sheetTitle: 'Job search efforts',
    name: 'Name',
    period: 'Period',
    total: 'Total',
    columns: { day: 'Date', employer: 'Employer', position: 'Position', place: 'Place', how: 'How', result: 'Result' },
    kinds: {
      application: 'Application',
      call: 'Call',
      fair: 'Job fair',
      agency: 'Agency',
      unsolicited: 'Unsolicited application',
      other: 'Other',
    },
    results: {
      saved: 'Open',
      filled: 'Open',
      applied: 'Open',
      interviewing: 'Interview',
      offer: 'Offer',
      rejected: 'Rejected',
      withdrawn: 'Withdrawn',
    },
    direct: 'Direct / Other',
  },
};

export const effortTexts = (lang: EffortLanguage): EffortSheetText => TEXTS[lang];

/** A whole calendar month as a range, or null for anything that is not one inside the accepted years. */
export function effortMonthRange(month: string): EffortRange | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const from = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const to = new Date(Date.UTC(year!, monthNumber!, 0)).toISOString().slice(0, 10);
  if (!isCalendarDay(from) || !isCalendarDay(to)) return null;
  return { from, to };
}

/** The current month in the owner's zone. */
export const defaultEffortMonth = (today: string) => today.slice(0, 7);

/**
 * Reads `month`, `from`, `to` and `lang` from the URL. A valid month wins; otherwise a valid
 * from/to range; anything else falls back to the current month. German is the default sheet language.
 */
export function resolveEffortParams(
  params: Record<string, string | string[] | undefined>,
  today: string,
): EffortParams {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const lang: EffortLanguage = one(params.lang) === 'en' ? 'en' : DEFAULT_EFFORT_LANGUAGE;
  const month = one(params.month);
  if (month) {
    const range = effortMonthRange(month);
    if (range) return { ...range, lang, month };
  }
  const from = one(params.from);
  const to = one(params.to);
  if (isCalendarDay(from) && isCalendarDay(to) && from <= to) {
    const wholeMonth = from.endsWith('-01') && effortMonthRange(from.slice(0, 7))?.to === to;
    return { from, to, lang, month: wholeMonth ? from.slice(0, 7) : '' };
  }
  const fallbackMonth = defaultEffortMonth(today);
  const range = effortMonthRange(fallbackMonth) ?? { from: today, to: today };
  return { ...range, lang, month: fallbackMonth };
}

/** Clean link to the report with a range and a language. */
export function effortsHref(range: Pick<EffortParams, 'from' | 'to' | 'month' | 'lang'>, lang = range.lang): string {
  const query = new URLSearchParams();
  if (range.month) query.set('month', range.month);
  else {
    query.set('from', range.from);
    query.set('to', range.to);
  }
  query.set('lang', lang);
  return `/analytics/efforts?${query.toString()}`;
}

const formatDay = (day: string, lang: EffortLanguage) => (lang === 'de'
  ? formatCalendarDay(day, { day: '2-digit', month: '2-digit', year: 'numeric' }, 'de-DE')
  : formatCalendarDay(day, { day: 'numeric', month: 'short', year: 'numeric' }, 'en-GB'));

/** The chosen range in the sheet's words. */
export function effortRangeLabel({ from, to }: EffortRange, lang: EffortLanguage): string {
  const start = formatDay(from, lang);
  if (from === to) return start;
  return `${start} – ${formatDay(to, lang)}`;
}

/** The job's stored source/channel, with a plain fallback when it is empty. */
function jobHow(source: string, lang: EffortLanguage): string {
  const trimmed = source.trim();
  return trimmed || effortTexts(lang).direct;
}

/**
 * Turns the raw job and own-entry rows into the sheet rows for one language, ordered by day and
 * employer. A row's key is stable across refreshes: `job:<id>` or `entry:<id>`.
 */
export function formatEffortRows(rows: readonly EffortSourceRow[], lang: EffortLanguage): EffortDisplayRow[] {
  const text = effortTexts(lang);
  const sorted = [...rows].sort((a, b) => (
    a.day.localeCompare(b.day)
    || a.employer.localeCompare(b.employer, lang === 'de' ? 'de-DE' : 'en-GB')
    || a.id.localeCompare(b.id)
  ));
  return sorted.map((row): EffortDisplayRow => {
    const common = {
      day: row.day,
      date: formatDay(row.day, lang),
      employer: row.employer,
      position: row.position,
    };
    if (row.type === 'job') {
      return {
        ...common,
        key: `job:${row.id}`,
        place: row.place,
        how: jobHow(row.source, lang),
        result: text.results[row.status],
        jobId: row.id,
      };
    }
    return {
      ...common,
      key: `entry:${row.id}`,
      place: '',
      how: text.kinds[row.kind],
      result: row.result,
      entryId: row.id,
      entry: {
        id: row.id,
        day: row.day,
        employer: row.employer,
        position: row.position,
        kind: row.kind,
        result: row.result,
      },
    };
  });
}

/** CSV for the sheet rows, through the shared helper that neutralises formulas. Dates stay ISO. */
export function effortsCsv(rows: readonly EffortDisplayRow[], lang: EffortLanguage): string {
  const text = effortTexts(lang);
  return csvTable(
    [text.columns.day, text.columns.employer, text.columns.position, text.columns.place, text.columns.how, text.columns.result],
    rows.map((row) => [row.day, row.employer, row.position, row.place, row.how, row.result]),
  );
}

export const effortsCsvFileName = ({ from, to }: EffortRange) => `efforts-${from}_${to}.csv`;
