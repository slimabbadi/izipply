import { FIELD_BY_KEY } from '@/lib/fields';
import type { FillFieldResult, FillReport, FillSource } from '@/lib/types';

/** How a source reads in the panel and summary. Labels only, matching the panel's wording. */
export function sourceText(source: FillSource): string {
  switch (source.kind) {
    case 'profile':
      // fullName has no profile field of its own: it is built from the name pair.
      return source.key === 'fullName'
        ? 'Profile: first and last name'
        : `Profile: ${FIELD_BY_KEY.get(source.key)?.label ?? source.key}`;
    case 'answer':
      return source.learnedFrom ? `Saved answer, learned from ${source.learnedFrom}` : 'Saved answer';
    case 'history':
      return source.section === 'education' ? 'Education' : 'Work experience';
    case 'resume':
      return 'Your résumé';
    case 'coverLetter':
      return 'Your cover letter';
  }
}

export interface FillSummaryEntry {
  label: string;
  source: string;
  reason?: string;
}

export interface FillSummary {
  changed: FillSummaryEntry[];
  moreChanged: number;
  leftAlone: FillSummaryEntry[];
  moreLeftAlone: number;
  failed: FillSummaryEntry[];
  moreFailed: number;
  awaiting: FillSummaryEntry[];
  moreAwaiting: number;
}

function entry(field: FillFieldResult): FillSummaryEntry {
  return { label: field.label, source: sourceText(field.source), ...(field.reason ? { reason: field.reason } : {}) };
}

function take(fields: FillFieldResult[], cap: number): [FillSummaryEntry[], number] {
  return [fields.slice(0, cap).map(entry), Math.max(0, fields.length - cap)];
}

/**
 * The report split into the summary's groups, capped so a long form stays readable.
 * The caller shows "and N more" for each remainder.
 */
export function summariseFill(report: FillReport, cap = 8): FillSummary {
  const limit = Math.max(1, cap);
  const fields = report.fields ?? [];
  const of = (outcome: FillFieldResult['outcome']) => fields.filter((field) => field.outcome === outcome);
  const [changed, moreChanged] = take(of('filled'), limit);
  const [leftAlone, moreLeftAlone] = take(of('leftAlone'), limit);
  const [failed, moreFailed] = take(of('failed'), limit);
  const [awaiting, moreAwaiting] = take(of('awaitingConfirmation'), limit);
  return { changed, moreChanged, leftAlone, moreLeftAlone, failed, moreFailed, awaiting, moreAwaiting };
}
