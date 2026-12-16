import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { absoluteSiteUrl, SITE_NAME } from '@/lib/site';
import { SiteFooter, SiteHeader } from '../chrome';
import { COPY, isLocale } from '../copy';
import { DemoApp } from '../demo-app';
import { Shot } from '../fragments';

export async function generateMetadata({ params }: PageProps<'/[locale]/demo'>): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const copy = COPY[locale];
  const url = absoluteSiteUrl(`/${locale}/demo`);
  const image = absoluteSiteUrl(`/${locale}/og`);
  const de = absoluteSiteUrl('/de/demo');
  const en = absoluteSiteUrl('/en/demo');
  return {
    title: { absolute: copy.demoPage.meta.title },
    description: copy.demoPage.meta.description,
    robots: { index: true, follow: true },
    alternates:
      url && de && en
        ? { canonical: url, languages: { de, en, 'x-default': en } }
        : undefined,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: copy.demoPage.meta.title,
      description: copy.demoPage.meta.description,
      url,
      locale: locale === 'de' ? 'de_DE' : 'en_US',
      alternateLocale: locale === 'de' ? 'en_US' : 'de_DE',
      ...(image
        ? { images: [{ url: image, width: 1200, height: 630, alt: copy.meta.ogAlt }] }
        : { images: [] }),
    },
    twitter: {
      card: 'summary_large_image',
      title: copy.demoPage.meta.title,
      description: copy.demoPage.meta.description,
      ...(image ? { images: [image] } : { images: [] }),
    },
  };
}

export default async function DemoPage({ params }: PageProps<'/[locale]/demo'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];
  const other = copy.other.locale;

  return (
    <>
      <SiteHeader locale={locale} otherHref={`/${other}/demo`} />
      <main id="content" className="lp-wrap lp-demo">
        <p className="lp-demo-back"><Link href={`/${locale}`}>{copy.demoPage.back}</Link></p>
        <h1>{copy.demoPage.heading}</h1>
        <p className="lp-demo-lede">{copy.demoPage.intro}</p>
        <Shot interactive label={copy.demoPage.figure} caption={copy.exampleData} className="lp-shot--demo">
          <DemoApp key={locale} locale={locale} variant="page" />
        </Shot>
      </main>
      <SiteFooter locale={locale} otherHref={`/${other}/demo`} />
    </>
  );
}
