import { formatCalendarDay } from '@shared/calendar-day';
import type { Status } from '@shared/types';
import { addDays } from './zone';

/**
 * Every widget Home can show, in the order a fresh Home puts them: what waits for the owner's answer
 * or has a date, then the job lists, then summaries of what another page already shows.
 */
export const HOME_WIDGET_IDS = [
  'replies',
  'schedule',
  'suggestions',
  'found',
  'waiting',
  'calendar',
  'events',
  'board',
  'analytics',
  'efforts',
  'gmail',
  'trash',
] as const;
export type HomeWidgetId = (typeof HOME_WIDGET_IDS)[number];

/**
 * Which widgets a fresh Home turns on: only the ones the owner acts on. The summaries stay available in
 * Customize. Agent suggestions can be answered nowhere else, and the board sends unnamed found mail
 * here, so both stay on.
 */
export const DEFAULT_HOME_WIDGETS: Record<HomeWidgetId, boolean> = {
  replies: true,
  schedule: true,
  suggestions: true,
  found: true,
  waiting: true,
  calendar: false,
  events: false,
  board: false,
  analytics: false,
  efforts: false,
  gmail: false,
  trash: false,
};

/** Which widgets take the whole row on a wide screen. */
const HOME_FULL_WIDGETS: ReadonlySet<HomeWidgetId> = new Set(['waiting', 'replies', 'suggestions', 'found', 'events']);
export type HomeWidgetSpan = 'wide' | 'third' | 'half';
export interface HomeWidgetPlacement {
  span: HomeWidgetSpan;
  /** In the two-column layout, a run of an odd number of small widgets ends on a full row. */
  narrowFull: boolean;
}

/**
 * Column spans for the wide (three-column) Home grid, plus the narrow-row flag. Full widgets span
 * the row; consecutive small widgets fill rows of three where they can, and pair into halves when
 * a run would leave one behind. In the two-column layout small widgets share rows evenly, and an
 * odd last one takes the full row instead of leaving an orphan gap.
 */
export function homeWidgetSpans(ids: readonly HomeWidgetId[]): Map<HomeWidgetId, HomeWidgetPlacement> {
  const spans = new Map<HomeWidgetId, HomeWidgetPlacement>();
  let run: HomeWidgetId[] = [];
  const flush = () => {
    const count = run.length;
    if (count === 1) spans.set(run[0]!, { span: 'wide', narrowFull: false });
    else if (count > 1) {
      const thirds = count % 3 === 0 ? count : count % 3 === 2 ? count - 2 : count - 4;
      const odd = count % 2 === 1;
      run.forEach((id, index) => spans.set(id, {
        span: index < thirds ? 'third' : 'half',
        narrowFull: odd && index === count - 1,
      }));
    }
    run = [];
  };
  for (const id of ids) {
    if (HOME_FULL_WIDGETS.has(id)) {
      flush();
      spans.set(id, { span: 'wide', narrowFull: false });
    } else run.push(id);
  }
  flush();
  return spans;
}

/** How many days of recent events Home lists. */
export const HOME_RANGES = [1, 3, 7] as const;
export type HomeRange = (typeof HOME_RANGES)[number];
export const DEFAULT_HOME_RANGE: HomeRange = 3;

export interface HomeWidgetSetting {
  id: HomeWidgetId;
  on: boolean;
}

export interface HomeLayout {
  widgets: HomeWidgetSetting[];
  range: HomeRange;
}

export type HomeLayoutSaveResult =
  | { ok: true; layout: HomeLayout }
  | { ok: false; message: string };

export const HOME_WIDGET_META: Record<HomeWidgetId, { label: string; description: string }> = {
  waiting: {
    label: 'Waiting to hear',
    description: 'Applications waiting for an answer, with Follow up, No response and the other job lists.',
  },
  replies: {
    label: 'Replies to check',
    description: 'Mail filed under a job that you still need to accept or ignore. Shown only while one waits, or as one line while Gmail isn’t working.',
  },
  suggestions: {
    label: 'Agent suggestions',
    description: 'Changes an agent asked for. Shown only while one waits for your decision.',
  },
  found: {
    label: 'Found in your email',
    description: 'Past applications found in your mail. Shown only while one is not on the board yet.',
  },
  schedule: {
    label: 'Schedule',
    description: 'Overdue follow-ups, deadlines and interviews, plus the next 7 days. Shown only while something is due.',
  },
  gmail: {
    label: 'Gmail connection',
    description: 'What the worker last recorded about reading your mail.',
  },
  analytics: {
    label: 'Analytics',
    description: 'Applications sent this week and last week, and your response share.',
  },
  calendar: {
    label: 'Upcoming calendar',
    description: 'What is on your calendar in the next 7 days.',
  },
  efforts: {
    label: 'Proof of efforts',
    description: 'Applications and your own records for the current month.',
  },
  board: {
    label: 'Board counts',
    description: 'How many jobs are in each status, each linking to the board.',
  },
  trash: {
    label: 'Trash and ignored mail',
    description: 'Shown only while something is in Trash or ignored.',
  },
  events: {
    label: 'Recent events',
    description: 'What happened in the last 1, 3 or 7 days.',
  },
};

/** A saved or posted layout: keeps explicit choices and order, drops unknown widgets, and adds missing ones at the end with their defaults. */
export function parseHomeLayout(raw: unknown): HomeLayout {
  const source = raw && typeof raw === 'object' ? raw as { widgets?: unknown; range?: unknown } : {};
  const seen = new Set<HomeWidgetId>();
  const widgets: HomeWidgetSetting[] = [];
  if (Array.isArray(source.widgets)) {
    for (const entry of source.widgets) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, on } = entry as { id?: unknown; on?: unknown };
      if (!isHomeWidgetId(id) || seen.has(id)) continue;
      seen.add(id);
      widgets.push({ id, on: on !== false });
    }
  }
  for (const id of HOME_WIDGET_IDS) {
    if (!seen.has(id)) widgets.push({ id, on: DEFAULT_HOME_WIDGETS[id] });
  }
  return {
    widgets,
    range: isHomeRange(source.range) ? source.range : DEFAULT_HOME_RANGE,
  };
}

/** The parser's other name, kept where a caller reads a layout as merging it with the current defaults. */
export const mergeHomeLayout = parseHomeLayout;

export function defaultHomeLayout(): HomeLayout {
  return {
    widgets: HOME_WIDGET_IDS.map((id) => ({ id, on: DEFAULT_HOME_WIDGETS[id] })),
    range: DEFAULT_HOME_RANGE,
  };
}

export const isHomeWidgetId = (value: unknown): value is HomeWidgetId =>
  typeof value === 'string' && (HOME_WIDGET_IDS as readonly string[]).includes(value);

export const isHomeRange = (value: unknown): value is HomeRange =>
  value === 1 || value === 3 || value === 7;

export type HomeEventKind = 'status' | 'job' | 'reply' | 'activity-scheduled' | 'activity-completed' | 'effort';

/** One thing that happened in the chosen range, in the owner's calendar day. */
export interface HomeEvent {
  key: string;
  kind: HomeEventKind;
  at: number;
  /** The clock time in the owner's time zone, as 14:30. */
  time: string;
  day: string;
  /** What happened, as a short line: "Moved to Interviewing". */
  label: string;
  /** The status the event's status word names, when it has one, so the word can take its colour. */
  status?: Status;
  /** The job or record the line is about: "Acme · Developer". */
  detail: string;
  href: string;
}

export interface HomeEventGroup {
  day: string;
  label: string;
  events: HomeEvent[];
}

/** Groups newest-first events by their owner-time-zone day, keeping newest days first. */
export function groupHomeEvents(events: HomeEvent[], today: string): HomeEventGroup[] {
  const groups = new Map<string, HomeEvent[]>();
  for (const event of events) {
    const list = groups.get(event.day);
    if (list) list.push(event);
    else groups.set(event.day, [event]);
  }
  return [...groups].map(([day, items]) => ({ day, label: homeDayLabel(day, today), events: items }));
}

function homeDayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return formatCalendarDay(
    day,
    sameYear
      ? { weekday: 'short', day: 'numeric', month: 'short' }
      : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
  );
}
