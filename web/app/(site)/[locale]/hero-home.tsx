import type { WaitlistLocale } from '@/lib/waitlist';
import { HERO_FIXTURES } from './hero-fixtures';
import { HeroHomeClient } from './hero-home-client';

/**
 * Passes only the active locale's fixtures to the client component, so the other language's
 * replies and schedule are not serialized into the page or its JavaScript.
 */
export function HeroHome({ locale }: { locale: WaitlistLocale }) {
  return <HeroHomeClient locale={locale} fixtures={HERO_FIXTURES[locale]} />;
}
