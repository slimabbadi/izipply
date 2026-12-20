import type { Application, ResumeMeta, ResumeSlot } from './types';
import { STATUS_LABEL } from './types';

// Excel, Sheets and LibreOffice run a cell that starts with one of these as a formula.
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(v: unknown): string {
  const text = v == null ? '' : String(v);
  const s = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const day = (t?: number) => (t ? new Date(t).toISOString().slice(0, 10) : '');

/** A CSV with the given header and rows, every cell protected against spreadsheet formulas. */
export function csvTable(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** Stable column order: Company, Title, Location, Status, Applied, Added, Source, URL, Notes. */
export function applicationsCsv(apps: Application[]): string {
  const header = ['Company', 'Title', 'Location', 'Status', 'Applied', 'Added', 'Source', 'URL', 'Notes'];
  const rows = apps.map((a) => [
    a.company,
    a.title,
    a.location,
    STATUS_LABEL[a.status],
    day(a.appliedAt),
    day(a.createdAt),
    a.source,
    a.url,
    a.notes,
  ]);
  return csvTable(header, rows);
}

/** The name a stored document keeps when downloaded, stripped of any path parts. */
export function documentFileName(name: string, fallback = 'document'): string {
  const base = name.trim().split(/[\\/]/).pop()?.replace(/[<>:"|?*\u0000-\u001f]/g, '-').trim();
  return base && base !== '.' && base !== '..' ? base : fallback;
}

export interface StoredDocument {
  label: string;
  slot: ResumeSlot;
  file: ResumeMeta;
}

/** The files kept with the profile, in the order Settings offers them. Only their metadata is in the store. */
export function storedDocuments(data: { resume: ResumeMeta | null; coverLetter: ResumeMeta | null }): StoredDocument[] {
  return [
    data.resume && { label: 'Resume', slot: 'resume' as const, file: data.resume },
    data.coverLetter && { label: 'Cover letter', slot: 'coverLetter' as const, file: data.coverLetter },
  ].filter((document): document is StoredDocument => !!document);
}

/**
 * Start one download per document, one at a time so a browser doesn't drop them, and keep going
 * after a failure. Returns how many downloads started. Bytes are loaded on demand through `save`.
 */
export async function downloadStoredDocuments(
  documents: StoredDocument[],
  save: (file: ResumeMeta, document: StoredDocument) => Promise<unknown>,
): Promise<number> {
  let started = 0;
  for (const document of documents) {
    try {
      await save(document.file, document);
      started++;
    } catch {
      // The caller reports the shortfall; the remaining files still get their turn.
    }
  }
  return started;
}
