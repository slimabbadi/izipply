import { absoluteSiteUrl, SITE_NAME } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';
import { LANDING } from './landing-copy';

export function shareImages(locale: WaitlistLocale) {
  const { title, note } = LANDING[locale].hero;
  // The PNG can be cached for a year. Give the new artwork a distinct URL.
  const url = absoluteSiteUrl(`/${locale}/og?v=2`);
  return url ? [{ url, width: 1200, height: 630, alt: `${SITE_NAME}. ${title.join(' ')} ${note}` }] : [];
}
