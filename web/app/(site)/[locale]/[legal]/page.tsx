import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { missingFields, OPERATOR, type LegalPage } from '@/lib/legal';
import { absoluteSiteUrl, SITE_NAME } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';
import { SiteFooter, SiteHeader } from '../chrome';
import { isLocale } from '../copy';
import { LEGAL_SLUGS, legalPageFor, legalPath } from '../legal-paths';
import { legalText } from './texts';

type Params = { locale: WaitlistLocale; page: LegalPage };

export function generateStaticParams({ params }: { params: { locale: string } }) {
  if (!process.env.SITE_URL?.trim() || !isLocale(params.locale)) return [];
  return Object.values(LEGAL_SLUGS[params.locale]).map((legal) => ({ legal }));
}

async function resolve(params: Promise<{ locale: string; legal: string }>): Promise<Params | undefined> {
  const { locale, legal } = await params;
  if (!isLocale(locale)) return undefined;
  const page = legalPageFor(locale, legal);
  return page ? { locale, page } : undefined;
}

export async function generateMetadata({ params }: PageProps<'/[locale]/[legal]'>): Promise<Metadata> {
  const resolved = await resolve(params);
  if (!resolved) return { title: { absolute: `Page not found – ${SITE_NAME}` } };
  const { locale, page } = resolved;
  const text = legalText(locale, page, OPERATOR);
  const complete = missingFields(page).length === 0;
  const url = absoluteSiteUrl(legalPath(locale, page));
  const de = absoluteSiteUrl(legalPath('de', page));
  const en = absoluteSiteUrl(legalPath('en', page));
  return {
    title: { absolute: `${text.title} – ${SITE_NAME}` },
    description: text.description,
    // An imprint without the operator's details must not be what a search engine shows.
    robots: complete ? { index: true, follow: true } : { index: false, follow: true },
    alternates: url && de && en ? { canonical: url, languages: { de, en } } : undefined,
  };
}

export default async function LegalRoute({ params }: PageProps<'/[locale]/[legal]'>) {
  const resolved = await resolve(params);
  if (!resolved) notFound();
  const { locale, page } = resolved;
  const text = legalText(locale, page, OPERATOR);
  const missing = missingFields(page);
  const other = locale === 'de' ? 'en' : 'de';
  const otherHref = `/${other}/${LEGAL_SLUGS[other][page]}`;

  return (
    <>
      <SiteHeader locale={locale} otherHref={otherHref} />
      <main id="content" className="lp-wrap lp-legal">
        <h1>{text.title}</h1>
        {missing.length > 0 && (
          <div className="lp-legal-pending" role="note" data-missing={missing.join(' ')}>
            <strong>{text.pending.title}</strong>
            <p>{text.pending.text}</p>
          </div>
        )}
        <div className="lp-legal-body">{text.body}</div>
      </main>
      <SiteFooter locale={locale} otherHref={otherHref} />
    </>
  );
}
