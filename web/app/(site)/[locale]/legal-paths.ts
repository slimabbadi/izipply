import type { LegalPage } from '@/lib/legal';
import type { WaitlistLocale } from '@/lib/waitlist';

/** Each legal page has the address a reader of that language expects. */
export const LEGAL_SLUGS: Record<WaitlistLocale, Record<LegalPage, string>> = {
  de: { imprint: 'impressum', privacy: 'datenschutz' },
  en: { imprint: 'imprint', privacy: 'privacy' },
};

export const legalPath = (locale: WaitlistLocale, page: LegalPage) => `/${locale}/${LEGAL_SLUGS[locale][page]}`;

/** The legal page `slug` names in `locale`, or `undefined` for any other address. */
export function legalPageFor(locale: WaitlistLocale, slug: string): LegalPage | undefined {
  const entry = Object.entries(LEGAL_SLUGS[locale]).find(([, value]) => value === slug);
  return entry?.[0] as LegalPage | undefined;
}
