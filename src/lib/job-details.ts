/**
 * The posting details kept with a job: company metadata, requirements and tasks. They are read from a
 * page, so every value is untrusted. This module holds their limits and their one cleaning, shared by
 * the extension (extraction, local edits, restore) and the server (sync push, web edits, import).
 */
import type { Application, CompanyMeta } from './types';
import { capPostingText } from './posting-text';

export const DETAIL_LIMITS = {
  items: 40,
  item: 500,
  companyMeta: {
    website: 2000,
    industry: 200,
    size: 100,
    description: 2000,
    employmentType: 100,
    salary: 200,
    workMode: 50,
  },
} as const;

const META_KEYS = Object.keys(DETAIL_LIMITS.companyMeta) as (keyof CompanyMeta)[];

/**
 * One line of plain text, at most `max` long. Control characters and unpaired surrogates are dropped:
 * Postgres refuses NUL and lone surrogates in jsonb, and cutting at `max` can create the latter.
 */
export function cleanLine(value: string, max: number): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cs}]/gu, '')
    .trim()
    .slice(0, max)
    .replace(/\p{Cs}/gu, '')
    .trimEnd();
}

const isWebAddress = (value: string) => /^https?:\/\//i.test(value) && URL.canParse(value);

/** Cleaned, deduplicated and capped. Anything that isn't text with a letter or digit is dropped. */
export function sanitizeItems(items: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (out.length >= DETAIL_LIMITS.items) break;
    if (typeof item !== 'string') continue;
    const text = cleanLine(item, DETAIL_LIMITS.item);
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const key = text.toLowerCase().replace(/[\s.;,:!]+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Only the known keys, cleaned and capped. A website that isn't http(s), or is too long, is dropped. */
export function sanitizeCompanyMeta(meta: object): CompanyMeta {
  const source = meta as Record<string, unknown>;
  const out: CompanyMeta = {};
  for (const key of META_KEYS) {
    const value = source[key];
    if (typeof value !== 'string') continue;
    const max = DETAIL_LIMITS.companyMeta[key];
    // A cut address points somewhere else, so it is dropped rather than shortened.
    if (key === 'website' && (value.trim().length > max || !isWebAddress(value.trim()))) continue;
    const text = cleanLine(value, max);
    if (text) out[key] = text;
  }
  return out;
}

/** A job with its details cleaned. An absent detail stays absent, and an empty one stays empty. */
export function withCleanDetails<T extends Pick<Application, 'companyMeta' | 'requirements' | 'tasks'> & Partial<Pick<Application, 'postingText'>>>(job: T): T {
  return {
    ...job,
    ...(job.postingText !== undefined && { postingText: capPostingText(job.postingText) }),
    ...(job.companyMeta !== undefined && { companyMeta: sanitizeCompanyMeta(job.companyMeta) }),
    ...(job.requirements !== undefined && { requirements: sanitizeItems(job.requirements) }),
    ...(job.tasks !== undefined && { tasks: sanitizeItems(job.tasks) }),
  };
}
