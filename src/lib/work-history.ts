import type { EducationEntry, ExperienceEntry } from './types';

/** Caps so a damaged or oversized backup or edit can never grow local storage without bound. */
export const MAX_HISTORY_ENTRIES = 20;

/** Text limits per field; 0 marks a YYYY-MM month field. */
const FIELDS = {
  experience: { title: 120, company: 120, location: 120, startMonth: 0, endMonth: 0, description: 2000 },
  education: { school: 160, degree: 120, field: 120, startMonth: 0, endMonth: 0, years: 40, grade: 60 },
} as const;

type Section = keyof typeof FIELDS;

function text(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\r\n?/g, '\n').trim().slice(0, max).replace(/\p{Cs}/gu, '').trimEnd()
    : '';
}

/** "YYYY-MM" (what input[type=month] stores), or empty for invalid values. */
function month(value: unknown): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(clean) ? clean : '';
}

function cleanEntries<T>(section: Section, value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  const limits: Record<string, number> = FIELDS[section];
  const keys = Object.keys(limits);
  const out: T[] = [];
  for (const item of value) {
    if (out.length >= MAX_HISTORY_ENTRIES) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const entry: Record<string, unknown> = {};
    let hasContent = false;
    for (const key of keys) {
      const max = limits[key]!;
      const cleaned = max ? text(raw[key], max) : month(raw[key]);
      entry[key] = cleaned;
      if (cleaned) hasContent = true;
    }
    if (!hasContent) continue;
    if (section === 'experience') {
      const current = raw.current === true;
      entry.current = current;
      if (current) entry.endMonth = '';
    }
    out.push(entry as unknown as T);
  }
  return out;
}

export interface WorkHistory {
  experience: ExperienceEntry[];
  education: EducationEntry[];
}

/** The one sanitizer every write path uses: editor saves and backup restore. */
export function cleanWorkHistory(value: unknown): WorkHistory {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    experience: cleanEntries<ExperienceEntry>('experience', raw.experience),
    education: cleanEntries<EducationEntry>('education', raw.education),
  };
}
