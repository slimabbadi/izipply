import type { EducationEntry, ExperienceEntry } from './types';

/** Caps so a damaged or oversized backup or edit can never grow local storage without bound. */
export const MAX_HISTORY_ENTRIES = 20;

const LIMIT = {
  title: 120,
  company: 120,
  location: 120,
  description: 2000,
  school: 160,
  degree: 120,
  field: 120,
  years: 40,
  grade: 60,
} as const;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
}

/** "YYYY-MM" (what input[type=month] stores), or empty for invalid values. */
function month(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return '';
  return `${match[1]}-${match[2]}`;
}

function cleanExperience(value: unknown): ExperienceEntry[] {
  if (!Array.isArray(value)) return [];
  const out: ExperienceEntry[] = [];
  for (const item of value) {
    if (out.length >= MAX_HISTORY_ENTRIES) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const current = raw.current === true;
    const entry: ExperienceEntry = {
      title: text(raw.title, LIMIT.title),
      company: text(raw.company, LIMIT.company),
      location: text(raw.location, LIMIT.location),
      startMonth: month(raw.startMonth),
      endMonth: current ? '' : month(raw.endMonth),
      current,
      description: text(raw.description, LIMIT.description),
    };
    if (![entry.title, entry.company, entry.location, entry.startMonth, entry.endMonth, entry.description].some(Boolean)) continue;
    out.push(entry);
  }
  return out;
}

function cleanEducation(value: unknown): EducationEntry[] {
  if (!Array.isArray(value)) return [];
  const out: EducationEntry[] = [];
  for (const item of value) {
    if (out.length >= MAX_HISTORY_ENTRIES) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const entry: EducationEntry = {
      school: text(raw.school, LIMIT.school),
      degree: text(raw.degree, LIMIT.degree),
      field: text(raw.field, LIMIT.field),
      startMonth: month(raw.startMonth),
      endMonth: month(raw.endMonth),
      years: text(raw.years, LIMIT.years),
      grade: text(raw.grade, LIMIT.grade),
    };
    if (![entry.school, entry.degree, entry.field, entry.startMonth, entry.endMonth, entry.years, entry.grade].some(Boolean)) continue;
    out.push(entry);
  }
  return out;
}

export interface WorkHistory {
  experience: ExperienceEntry[];
  education: EducationEntry[];
}

/** The one sanitizer every write path uses: editor saves, backup restore and reads from storage. */
export function cleanWorkHistory(value: unknown): WorkHistory {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    experience: cleanExperience(raw.experience),
    education: cleanEducation(raw.education),
  };
}
