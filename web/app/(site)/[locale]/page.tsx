import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Mark } from '@shared-ui/icons';
import { absoluteSiteUrl, SITE_NAME } from '@/lib/site';
import { COPY, isLocale, type Copy } from './copy';
import { WaitlistForm } from './waitlist-form';

export async function generateMetadata({ params }: PageProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const { meta } = COPY[locale];
  const url = absoluteSiteUrl(`/${locale}`);
  const image = absoluteSiteUrl(`/${locale}/og`);
  const de = absoluteSiteUrl('/de');
  const en = absoluteSiteUrl('/en');
  return {
    title: { absolute: meta.title },
    description: meta.description,
    // Only a real locale page opts into indexing; an invalid `[locale]` falls through to the 404.
    robots: { index: true, follow: true },
    alternates:
      url && de && en
        ? { canonical: url, languages: { de, en, 'x-default': en } }
        : undefined,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: meta.title,
      description: meta.description,
      url,
      locale: locale === 'de' ? 'de_DE' : 'en_US',
      alternateLocale: locale === 'de' ? 'en_US' : 'de_DE',
      // Without SITE_URL there is no absolute origin to give the image, so it is left out entirely.
      ...(image
        ? { images: [{ url: image, width: 1200, height: 630, alt: 'izipply – job application autofill and tracking' }] }
        : { images: [] }),
    },
    twitter: {
      card: 'summary_large_image',
      title: meta.title,
      description: meta.description,
      ...(image ? { images: [image] } : { images: [] }),
    },
  };
}

/** The facts the page states about the product, and nothing it cannot support. */
function structuredData(locale: 'de' | 'en'): string {
  const copy = COPY[locale];
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    applicationCategory: 'BusinessApplication',
    description: copy.meta.description,
    url: absoluteSiteUrl(`/${locale}`),
    inLanguage: locale,
    isAccessibleForFree: true,
    featureList: copy.features.map((feature) => feature.title),
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function ExampleReply({ copy }: { copy: Copy['example'] }) {
  return (
    <figure className="wl-example">
      <div className="wl-reply">
        <div className="wl-meta">
          <span>{copy.source}</span>
          <span>{copy.time}</span>
          <span className="wl-tag">{copy.label}</span>
        </div>
        <p className="wl-subject">{copy.subject}</p>
        <blockquote>{copy.quote}</blockquote>
        <div className="wl-decision">
          <span className="status s-rejected">{copy.suggestion}</span>
          <span className="wl-actions" aria-hidden="true">
            <span className="btn primary">{copy.accept}</span>
            <span className="btn">{copy.ignore}</span>
          </span>
        </div>
      </div>
      <figcaption>{copy.caption}</figcaption>
    </figure>
  );
}

export default async function Landing({ params }: PageProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData(locale) }} />
      <header className="wl-bar">
        <div className="wl-wrap">
          <Link href={`/${locale}`} className="wl-brand" aria-label={copy.home}>
            <Mark />
            {SITE_NAME}
          </Link>
          <Link href={`/${copy.other.locale}`} className="wl-switch" lang={copy.other.locale} hrefLang={copy.other.locale} aria-label={copy.other.label}>
            {copy.other.name}
          </Link>
        </div>
      </header>

      <main>
        <div className="wl-wrap wl-hero">
          <div className="wl-intro">
            <h1>{copy.hero.title}</h1>
            <p className="wl-lede">{copy.hero.lede}</p>
            <WaitlistForm locale={locale} copy={copy.form} />
          </div>
          <ExampleReply copy={copy.example} />
        </div>

        <section className="wl-wrap wl-section" aria-labelledby="what">
          <h2 id="what">{copy.featuresTitle}</h2>
          <ul className="wl-features">
            {copy.features.map((feature, i) => (
              <li key={feature.title}>
                <h3>{feature.title}</h3>
                <div>
                  <p>{feature.text}</p>
                  {i === 0 && (
                    <ul className="wl-portals">
                      {copy.portals.map((name) => <li key={name}>{name}</li>)}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="wl-wrap wl-section" aria-labelledby="free">
          <h2 id="free">{copy.freeTitle}</h2>
          <div className="wl-prose">
            {copy.free.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </div>
        </section>
      </main>

      <footer className="wl-footer">
        <div className="wl-wrap">
          <span>{SITE_NAME}</span>
          {/* TODO(owner): replace with a link to the Impressum once the operator's details exist.
              Legally required for German-language sites before public launch. */}
          <span data-todo="impressum">{copy.legal}</span>
        </div>
      </footer>
    </>
  );
}
