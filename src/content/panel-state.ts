import { FIELD_BY_KEY } from '@/lib/fields';
import { formatDate } from '@/lib/field-rules';
import type { FieldRow, RowStatus, Target } from '@/lib/fill';
import type { UnsupportedFormReport } from '@/lib/report';
import type { Shape } from '@/lib/store';
import type { FillReport, JobInfo, ResumeVariant } from '@/lib/types';
import { lastVariant, liveVariants } from '@/lib/variants';
import { summariseFill } from './fill-summary';
import { revealField } from './reveal-field';

export const LAST_FILL_CAP = 8;

/** One field as the side panel shows it. `ref` is an opaque handle for revealing the field on the page. */
export interface PanelFieldRow {
  ref: string;
  kind: Target['kind'];
  question: string;
  key: string | null;
  history?: 'experience' | 'education';
  answer?: { id: string; answer: string; learnedFrom?: string };
  document?: 'resume' | 'coverLetter' | null;
  /** For upload rows, only the saved file's name, never its bytes. */
  value: string;
  shownValue: string;
  pageValue: string;
  copyValue: string;
  status: RowStatus;
  choices: string[];
  source: string;
  required: boolean;
  multiline: boolean;
  profileOptions?: { value: string; label: string }[];
}

export interface PanelJob {
  company: string;
  title: string;
  location: string;
  url: string;
  urlKey: string;
  source: string;
}

export interface PanelState {
  job: PanelJob;
  rows: PanelFieldRow[];
  report: UnsupportedFormReport | null;
}

export interface PanelRequestState {
  type: 'panel-state';
  variantId?: string | null;
}

export interface PanelRequestReveal {
  type: 'panel-reveal';
  ref: string;
}

export type PanelRequest = PanelRequestState | PanelRequestReveal;

export interface LastFillEntry {
  label: string;
  source: string;
  reason?: string;
}

export interface LastFillGroup {
  title: string;
  entries: LastFillEntry[];
  more: number;
}

/** The transient Last fill summary: labels, sources and reasons only, never field values. */
export interface LastFillView {
  filled: number;
  needsYou: number;
  note?: string;
  headline: string;
  groups: LastFillGroup[];
}

export interface PanelPortMessage {
  type: 'last-fill';
  lastFill: LastFillView | null;
}

export function sourceLabel(row: FieldRow): string {
  if (row.target.kind === 'file') {
    if (row.document === 'resume') return 'Your résumé';
    if (row.document === 'coverLetter') return 'Your cover letter';
    return 'izipply doesn’t upload this kind of file';
  }
  if (row.history) return row.history === 'education' ? 'Education' : 'Work experience';
  if (row.key === 'fullName') return 'Profile: first and last name';
  if (row.key) return `Profile: ${FIELD_BY_KEY.get(row.key)?.label ?? row.key}`;
  if (row.answer) return row.answer.learnedFrom ? `Saved answer, learned from ${row.answer.learnedFrom}` : 'Saved answer';
  return 'Not in your profile';
}

/** Display text for a saved value: enum labels instead of stored codes. */
export function shownValue(row: FieldRow): string {
  if (!row.key) return row.value;
  return FIELD_BY_KEY.get(row.key)?.options?.find((o) => o.value === row.value)?.label ?? row.value;
}

function pageIsGerman(): boolean {
  return typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('de');
}

/**
 * Exactly what fill would put in the field: trimmed, enum labels, a locale-formatted birth
 * date on text fields, and a file's name, never its contents.
 */
export function copyValue(row: FieldRow, german = pageIsGerman()): string {
  if (row.target.kind === 'file') return row.value.trim();
  if (row.key === 'birthDate' && row.target.inputType !== 'date' && row.target.kind !== 'dateParts') {
    const placeholder = row.target.el instanceof HTMLInputElement ? row.target.el.placeholder : '';
    return formatDate(row.value, placeholder, german).trim();
  }
  return shownValue(row).trim();
}

/**
 * Opaque refs for the side panel's reveal/look-up round trips. Refs stay stable for the same
 * DOM control while a page is open, and `clear()` forgets old targets so a stale ref cannot reveal
 * a field from an earlier state.
 */
export function createPanelRefs() {
  let next = 0;
  const byElement = new WeakMap<Element, string>();
  const targets = new Map<string, Target>();
  return {
    refFor(target: Target): string {
      let ref = byElement.get(target.el);
      if (!ref) {
        ref = `r${++next}`;
        byElement.set(target.el, ref);
      }
      targets.set(ref, target);
      return ref;
    },
    reveal(ref: string): boolean {
      const target = targets.get(ref);
      return target ? revealField(target) : false;
    },
    clear(): void {
      targets.clear();
    },
  };
}

export type PanelRefs = ReturnType<typeof createPanelRefs>;

/** The same variant choice the in-page panel makes: follow the last choice, null for the single résumé, or an id. */
export function describeRows(
  describe: (data: Shape, variant?: ResumeVariant) => FieldRow[],
  data: Shape,
  chosenVariantId?: string | null,
): { selectedVariant?: ResumeVariant; rows: FieldRow[] } {
  const variants = data.variants ?? [];
  const live = liveVariants(variants);
  const defaultVariant = lastVariant(variants, data.variantLinks ?? {});
  let selectedVariant: ResumeVariant | undefined;
  if (chosenVariantId === null) selectedVariant = undefined;
  else if (typeof chosenVariantId === 'string') selectedVariant = live.find((variant) => variant.id === chosenVariantId) ?? defaultVariant;
  else selectedVariant = defaultVariant;
  const effective = selectedVariant
    ? { ...data, resume: { name: selectedVariant.fileName, type: selectedVariant.type, size: selectedVariant.size, dataUrl: '' } }
    : data;
  return { selectedVariant, rows: describe(effective, selectedVariant) };
}

function serializePanelJob(job: JobInfo): PanelJob {
  return {
    company: job.company,
    title: job.title,
    location: job.location,
    url: job.url,
    urlKey: job.urlKey,
    source: job.source,
  };
}

export function serializePanelRow(row: FieldRow, ref: string, german = pageIsGerman()): PanelFieldRow {
  const options = row.key ? FIELD_BY_KEY.get(row.key)?.options : undefined;
  return {
    ref,
    kind: row.target.kind,
    question: row.question,
    key: row.key,
    ...(row.history && { history: row.history }),
    ...(row.answer && {
      answer: {
        id: row.answer.id,
        answer: row.answer.answer,
        ...(row.answer.learnedFrom && { learnedFrom: row.answer.learnedFrom }),
      },
    }),
    ...(row.document !== undefined && { document: row.document }),
    value: row.value,
    shownValue: shownValue(row),
    pageValue: row.pageValue,
    copyValue: copyValue(row, german),
    status: row.status,
    choices: [...row.choices],
    source: sourceLabel(row),
    required: row.target.required,
    multiline: row.target.el instanceof HTMLTextAreaElement || (row.answer?.answer.length ?? 0) > 80,
    ...(options?.length && { profileOptions: options.map(({ value, label }) => ({ value, label })) }),
  };
}

export function serializePanelState(input: {
  job: JobInfo;
  rows: FieldRow[];
  refs: PanelRefs;
  report: UnsupportedFormReport | null;
  german?: boolean;
}): PanelState {
  const german = input.german ?? pageIsGerman();
  input.refs.clear();
  const report = input.report
    ? {
      kind: 'unsupported-form' as const,
      domain: input.report.domain,
      language: input.report.language,
      formControls: input.report.formControls,
      extensionVersion: input.report.extensionVersion,
    }
    : null;
  return {
    job: serializePanelJob(input.job),
    rows: input.rows.map((row) => serializePanelRow(row, input.refs.refFor(row.target), german)),
    report,
  };
}

/**
 * The port payload for Last fill. `summariseFill` builds entries from labels, sources and reasons only,
 * so a stray property carrying a value is dropped before it can cross the port or reach the side panel.
 */
export function serializeLastFill(report: FillReport | null, cap = LAST_FILL_CAP): LastFillView | null {
  if (!report) return null;
  const filled = typeof report.filled === 'number' && Number.isFinite(report.filled) ? report.filled : 0;
  const needsYou = typeof report.needsYou === 'number' && Number.isFinite(report.needsYou) ? report.needsYou : 0;
  const fields = Array.isArray(report.fields) ? report.fields : [];
  const summary = summariseFill({ filled, needsYou, fields }, cap);
  const needed = needsYou
    ? ` ${needsYou} required ${needsYou === 1 ? 'field still needs' : 'fields still need'} you, outlined in amber.`
    : '';
  const groups: LastFillGroup[] = [
    { title: 'Changed', entries: summary.changed, more: summary.moreChanged },
    { title: 'Left alone', entries: summary.leftAlone, more: summary.moreLeftAlone },
    { title: "Couldn't fill", entries: summary.failed, more: summary.moreFailed },
    { title: 'Waiting for your confirmation', entries: summary.awaiting, more: summary.moreAwaiting },
  ].filter((group) => group.entries.length > 0);
  return {
    filled,
    needsYou,
    ...(typeof report.note === 'string' && report.note && { note: report.note }),
    headline: `${filled} ${filled === 1 ? 'field' : 'fields'} filled.${needed}`,
    groups,
  };
}
