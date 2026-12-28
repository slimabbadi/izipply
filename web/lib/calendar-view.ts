import type { Status } from '@shared/types';
import { calendarDay, formatCalendarDay } from '@shared/calendar-day';
import type { ActivityKind } from './activity-kind';
import type { InvitationView } from './invitation-view';
import { addDays } from './zone';

/**
 * Pure calendar page rules: URL parameters, visible ranges, day maths and labels. Kept out of the
 * database module so the client component can share them without pulling in the server's queries.
 */

/** The days the calendar accepts as its anchor and as an own entry's day. */
export const CALENDAR_MIN_DATE = '1900-01-01';
export const CALENDAR_MAX_DATE = '2199-12-31';

export const CALENDAR_VIEWS = ['month', 'week', 'list'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

export const CALENDAR_VIEW_LABEL: Record<CalendarView, string> = {
  month: 'Month',
  week: 'Week',
  list: 'List',
};

export const CALENDAR_FILTERS = [
  { key: 'applied', label: 'Applied' },
  { key: 'status', label: 'Status changes' },
  { key: 'interview', label: 'Interviews' },
  { key: 'follow-up', label: 'Follow-ups' },
  { key: 'deadline', label: 'Deadlines' },
  { key: 'email', label: 'Emails' },
  { key: 'mine', label: 'My entries' },
] as const;

export type CalendarFilter = (typeof CALENDAR_FILTERS)[number]['key'];
export const ALL_CALENDAR_FILTERS: readonly CalendarFilter[] = CALENDAR_FILTERS.map((filter) => filter.key);
export type CalendarItemType = CalendarFilter;

export interface CalendarItem {
  /** Stable key within one page: "applied:<job id>", "activity:<id>" and so on. */
  key: string;
  type: CalendarItemType;
  /** Calendar day in the owner's time zone, 2026-12-14. */
  day: string;
  /** Wall-clock time as stored, 14:30, or null for a date-only / all-day entry. */
  time: string | null;
  title: string;
  /** For the job a derived entry or scheduled item belongs to. */
  jobId?: string;
  jobName?: string;
  /** The company and role separately, so a narrow pill can lead with the company. */
  jobCompany?: string;
  jobRole?: string;
  notes?: string;
  /** Set on a job page schedule item that the owner marked done. */
  done?: boolean;
  /** The status colour for a status change or an applied entry. */
  status?: Status;
  /** The job was turned down, withdrawn or closed, so nothing scheduled for it is still to come. */
  closed?: boolean;
  /** Present for a job page schedule item, so it can be completed, edited or deleted. */
  activityId?: string;
  /** Present for one of the owner's own entries, so it can be edited or deleted. */
  entryId?: string;
  /** A pending interview invitation, drawn unconfirmed until the owner adds it. */
  suggested?: boolean;
  invitation?: InvitationView;
  source: 'derived' | 'activity' | 'entry' | 'invitation';
}

export const isActivityType = (type: CalendarItemType): type is ActivityKind => type === 'interview' || type === 'follow-up' || type === 'deadline';

export interface CalendarJob {
  id: string;
  label: string;
}

export interface CalendarRange {
  from: string;
  to: string;
}

export interface CalendarParams {
  view: CalendarView;
  /** The anchor day the view is centred on. */
  date: string;
  filters: CalendarFilter[];
  from: string;
  to: string;
}

const DAY = 86_400_000;
const dayNumber = (day: string) => Math.floor(calendarDay(day).getTime() / DAY);

/** True for a real calendar day written as YYYY-MM-DD, inside the range the calendar accepts. */
export function isCalendarDay(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value < CALENDAR_MIN_DATE || value > CALENDAR_MAX_DATE) return false;
  const parsed = calendarDay(value).getTime();
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

const clampCalendarDate = (day: string) => (
  day < CALENDAR_MIN_DATE ? CALENDAR_MIN_DATE : day > CALENDAR_MAX_DATE ? CALENDAR_MAX_DATE : day
);

const isView = (value: string | undefined): value is CalendarView =>
  !!value && (CALENDAR_VIEWS as readonly string[]).includes(value);

export const isCalendarFilter = (value: string): value is CalendarFilter =>
  (ALL_CALENDAR_FILTERS as readonly string[]).includes(value);

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Parses the comma-separated filter parameter. Missing or unusable means everything is shown. */
export function readCalendarFilters(raw: string | undefined): CalendarFilter[] {
  if (raw === undefined) return [...ALL_CALENDAR_FILTERS];
  if (raw === 'none') return [];
  const wanted = new Set(raw.split(',').map((part) => part.trim()).filter(isCalendarFilter));
  if (!wanted.size) return [...ALL_CALENDAR_FILTERS];
  return ALL_CALENDAR_FILTERS.filter((key) => wanted.has(key));
}

/** The month a day belongs to, as 2026-12. */
export const monthOf = (day: string) => day.slice(0, 7);

/** The last day of the month a day belongs to. */
export function endOfMonth(day: string): string {
  const [year, month] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`;
}

/** The Monday-to-Sunday days of the week a day belongs to. */
export function weekDays(day: string): string[] {
  const offset = (calendarDay(day).getUTCDay() + 6) % 7;
  const start = addDays(day, -offset);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** Every day in the month grid, Monday first, between 4 and 6 whole weeks. */
export function monthGrid(day: string): string[] {
  const firstOfMonth = `${monthOf(day)}-01`;
  const offset = (calendarDay(firstOfMonth).getUTCDay() + 6) % 7;
  const start = addDays(firstOfMonth, -offset);
  const daysInMonth = dayNumber(endOfMonth(firstOfMonth)) - dayNumber(firstOfMonth) + 1;
  const total = Math.ceil((offset + daysInMonth) / 7) * 7;
  return Array.from({ length: total }, (_, index) => addDays(start, index));
}

/** The visible days and SQL range for a view centred on a day. Both range edges are inclusive. */
export function calendarRange(view: CalendarView, date: string): CalendarRange {
  if (view === 'week') {
    const days = weekDays(date);
    return { from: days[0]!, to: days[6]! };
  }
  if (view === 'list') return { from: `${monthOf(date)}-01`, to: endOfMonth(date) };
  const grid = monthGrid(date);
  return { from: grid[0]!, to: grid[grid.length - 1]! };
}

/**
 * Reads `view`, `date` and `f` from the page's search params. Anything unusable falls back to the
 * current month on today, with every entry type shown.
 */
export function resolveCalendarParams(
  params: Record<string, string | string[] | undefined>,
  today: string,
): CalendarParams {
  const viewValue = first(params.view);
  const view = isView(viewValue) ? viewValue : 'month';
  const dateValue = first(params.date);
  const date = isCalendarDay(dateValue) ? dateValue : today;
  const filters = readCalendarFilters(first(params.f));
  return { view, date, filters, ...calendarRange(view, date) };
}

/** The calendar address for a state. Defaults stay out of the query string so links stay short. */
export function calendarHref(
  state: { view: CalendarView; date: string; filters: readonly CalendarFilter[] },
  today: string,
): string {
  const query: string[] = [];
  if (state.view !== 'month') query.push(`view=${state.view}`);
  if (state.date !== today) query.push(`date=${state.date}`);
  const all = state.filters.length === ALL_CALENDAR_FILTERS.length
    && ALL_CALENDAR_FILTERS.every((key) => state.filters.includes(key));
  if (!all) query.push(`f=${state.filters.length ? state.filters.join(',') : 'none'}`);
  return query.length ? `/calendar?${query.join('&')}` : '/calendar';
}

/** Adds months to a day, keeping its day-of-month when the target month has it, else its last day. */
function addMonths(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const target = new Date(Date.UTC(year!, month! - 1 + delta, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(date!, last)).padStart(2, '0')}`;
}

function rawShiftCalendarDate(date: string, view: CalendarView, direction: -1 | 1): string {
  if (view === 'week') return addDays(date, direction * 7);
  return addMonths(date, direction);
}

/** True when one step in this direction stays inside the accepted calendar range. */
export function canShiftCalendarDate(date: string, view: CalendarView, direction: -1 | 1): boolean {
  const next = rawShiftCalendarDate(date, view, direction);
  return next >= CALENDAR_MIN_DATE && next <= CALENDAR_MAX_DATE;
}

/** Moves the anchor day one step back or forward for the current view, clamped to the accepted range. */
export function shiftCalendarDate(date: string, view: CalendarView, direction: -1 | 1): string {
  return clampCalendarDate(rawShiftCalendarDate(date, view, direction));
}

/** The month/year heading, as "December 2026". */
export const monthYearLabel = (day: string) =>
  formatCalendarDay(day, { month: 'long', year: 'numeric' });

export const shortDayLabel = (day: string) =>
  formatCalendarDay(day, { day: 'numeric', month: 'short' });

export const fullDayLabel = (day: string) =>
  formatCalendarDay(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export const weekdayShort = (day: string) => formatCalendarDay(day, { weekday: 'short' });

export const dayOfMonth = (day: string) => Number(day.slice(8, 10));

/** "30 Nov – 10 Jan 2027", with the year only where it is needed. */
export function calendarRangeLabel({ from, to }: CalendarRange): string {
  const a = calendarDay(from);
  const b = calendarDay(to);
  const short = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  const full = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  if (from === to) return full.format(a);
  return a.getUTCFullYear() === b.getUTCFullYear()
    ? `${short.format(a)} – ${full.format(b)}`
    : `${full.format(a)} – ${full.format(b)}`;
}

/** Order within one day: all-day entries first, then timed entries in wall-clock order, then a stable tie-break. */
export function compareCalendarItems(a: CalendarItem, b: CalendarItem): number {
  if (a.time !== b.time) {
    if (a.time === null) return -1;
    if (b.time === null) return 1;
    return a.time < b.time ? -1 : 1;
  }
  return a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
}

/**
 * What an entry asks of the owner. `ahead` is an interview or deadline still to come, the only entries the calendar
 * tints. `due` is a scheduled item that has come or passed without being ticked off. Everything else is a record.
 */
export function calendarUrgency(item: CalendarItem, today: string): 'ahead' | 'due' | undefined {
  if (item.done || item.closed) return undefined;
  if (item.suggested) return item.day >= today ? 'ahead' : undefined;
  if (item.source !== 'activity') return undefined;
  if (item.type !== 'follow-up' && item.day >= today) return 'ahead';
  return item.day <= today ? 'due' : undefined;
}

/** Groups items by day for the list view, in ascending calendar order. */
export function groupCalendarItems(items: readonly CalendarItem[]): { day: string; items: CalendarItem[] }[] {
  const byDay = Map.groupBy(items, (item) => item.day);
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, dayItems]) => ({ day, items: [...dayItems].sort(compareCalendarItems) }));
}
