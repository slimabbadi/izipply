import { readSnapshot, replaceAll, updateSettings } from './store';
import type { RestoreCounts } from './store';
import type { Profile, Resume, ResumeVariant } from './types';
import { isTombstone } from './variants';

export { applicationsCsv } from './csv';

const FORMAT = 'jobfill-backup';
/** 2 adds the résumé variants and their per-application links. */
const VERSION = 2;

/**
 * A variant's bytes live under their own key, so each file is nested with its metadata in the backup.
 * A tombstone's bytes are already gone: its name travels, the file does not. A live variant whose bytes
 * are missing travels as a tombstone too, because a backup this reader would refuse is worse than a record
 * that says plainly the file is gone.
 */
function exportedVariants(variants: ResumeVariant[], files: Map<string, Resume>, at: number) {
  return variants.map((variant) => {
    if (isTombstone(variant)) return variant;
    const file = files.get(variant.id);
    return file ? { ...variant, deletedAt: null, file } : { ...variant, deletedAt: at };
  });
}

export async function backupJson(): Promise<string> {
  const { data, files } = await readSnapshot();
  const exportedAt = new Date();
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    exportedAt: exportedAt.toISOString(),
    ...data,
    variants: exportedVariants(data.variants, files, exportedAt.getTime()),
  }, null, 2);
}

/** From a page. The background records its own weekly backups with `updateLocalSettings`. */
export const markBackedUp = () => updateSettings({ lastBackupAt: Date.now() });

export function backupFileName(date = new Date()): string {
  return `jobfill-backup-${date.toISOString().slice(0, 10)}.json`;
}

/**
 * Replace everything with a backup's contents. Throws with a readable message on bad input.
 * Version 1, or no version at all, restores what the file holds and invents no variant. Any other version
 * than 1 or 2 is refused, because reading it as one of them would drop what this reader doesn't know.
 */
export async function restoreJson(text: string): Promise<RestoreCounts> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('This file isn’t valid JSON. Choose a file exported from Jobfill.');
  }
  if (parsed?.format !== FORMAT) throw new Error('This file isn’t a Jobfill backup.');
  const { version } = parsed;
  if (version !== undefined && version !== 1 && version !== VERSION) {
    throw new Error(typeof version === 'number' && version > VERSION
      ? 'This backup was made by a newer Jobfill. Update the extension to restore it.'
      : 'This backup has a version Jobfill doesn’t recognise, so nothing was changed.');
  }
  const v2 = version === VERSION;
  // A version 2 list that is there must be a list: `null` or a number would otherwise read as empty and clear.
  if (v2 && parsed.answers !== undefined && !Array.isArray(parsed.answers)) {
    throw new Error('The backup’s saved answers are damaged, so nothing was changed.');
  }
  const answers = Array.isArray(parsed.answers) ? parsed.answers : [];
  // Absent means empty; anything else, `null` included, goes to the background to be validated as it is.
  const orEmpty = (value: unknown, empty: unknown) => (value === undefined ? empty : value);
  return replaceAll({
    profile: (parsed.profile as Profile) ?? {},
    resume: (parsed.resume as Resume | null) ?? null,
    coverLetter: (parsed.coverLetter as Resume | null) ?? null,
    answers,
    applications: v2 ? orEmpty(parsed.applications, []) : parsed.applications ?? [],
    settings: parsed.settings,
    variants: v2 ? orEmpty(parsed.variants, []) : [],
    variantLinks: v2 ? orEmpty(parsed.variantLinks, {}) : {},
  });
}

export function downloadText(text: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
