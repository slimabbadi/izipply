import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { absoluteSiteUrl, REPO_URL, repoFile, SITE_NAME } from '@/lib/site';
import { SiteFooter, SiteHeader } from '../chrome';
import { COPY, isLocale, TESTED_SYSTEMS } from '../copy';
import { DataDiagram, FillDiagram, RepliesDiagram } from '../diagrams';
import { AgentFragment, Shot } from '../fragments';

export async function generateMetadata({ params }: PageProps<'/[locale]/how-it-works'>): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const copy = COPY[locale];
  const url = absoluteSiteUrl(`/${locale}/how-it-works`);
  const image = absoluteSiteUrl(`/${locale}/og`);
  const de = absoluteSiteUrl('/de/how-it-works');
  const en = absoluteSiteUrl('/en/how-it-works');
  return {
    title: { absolute: copy.howPage.meta.title },
    description: copy.howPage.meta.description,
    robots: { index: true, follow: true },
    alternates:
      url && de && en
        ? { canonical: url, languages: { de, en, 'x-default': en } }
        : undefined,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: copy.howPage.meta.title,
      description: copy.howPage.meta.description,
      url,
      locale: locale === 'de' ? 'de_DE' : 'en_US',
      alternateLocale: locale === 'de' ? 'en_US' : 'de_DE',
      ...(image
        ? { images: [{ url: image, width: 1200, height: 630, alt: copy.meta.ogAlt }] }
        : { images: [] }),
    },
    twitter: {
      card: 'summary_large_image',
      title: copy.howPage.meta.title,
      description: copy.howPage.meta.description,
      ...(image ? { images: [image] } : { images: [] }),
    },
  };
}

function Head({ id, title, rest }: { id?: string; title: string; rest: string }) {
  return (
    <h2 id={id} className="lp-h2">
      {title} <span>{rest}</span>
    </h2>
  );
}

export default async function HowItWorksPage({ params }: PageProps<'/[locale]/how-it-works'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];
  const other = copy.other.locale;

  return (
    <>
      <SiteHeader locale={locale} otherHref={`/${other}/how-it-works`} />
      <main id="content" className="lp-wrap lp-how">
        <p className="lp-demo-back"><Link href={`/${locale}`}>{copy.howPage.back}</Link></p>
        <h1>{copy.howPage.heading}</h1>
        <p className="lp-demo-lede">{copy.howPage.intro}</p>

        <section className="lp-how-block" aria-labelledby="fill-title">
          <div className="lp-copy">
            <Head id="fill-title" title={copy.forms.head.title} rest={copy.forms.head.rest} />
            <p className="lp-body">{copy.forms.text}</p>
            <p className="lp-never">{copy.forms.never}</p>
          </div>
          <FillDiagram locale={locale} />
          <div className="lp-tested">
            <p>{copy.forms.tested}</p>
            <ul>{TESTED_SYSTEMS.map((name) => <li key={name}>{name}</li>)}</ul>
            <p>
              {copy.forms.testedNote} <a href={`${REPO_URL}/issues/new`}>{copy.forms.report}</a>
            </p>
          </div>
        </section>

        <section className="lp-how-block" aria-labelledby="replies-title">
          <div className="lp-copy">
            <Head id="replies-title" title={copy.loop.head.title} rest={copy.loop.head.rest} />
            <p className="lp-body">{copy.loop.text}</p>
            <ul className="lp-points">
              {copy.loop.points.map((point) => (
                <li key={point.name}>
                  <b>{point.name}</b> {point.text}
                </li>
              ))}
            </ul>
          </div>
          <RepliesDiagram locale={locale} />
          <div className="lp-copy">
            <Head title={copy.board.head.title} rest={copy.board.head.rest} />
            <p className="lp-body">{copy.board.text}</p>
            <ul className="lp-points">
              {copy.board.points.map((point) => (
                <li key={point.name}>
                  <b>{point.name}</b> {point.text}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-how-block" aria-labelledby="data-title">
          <div className="lp-copy">
            <Head id="data-title" title={copy.privacy.head.title} rest={copy.privacy.head.rest} />
            <p className="lp-body">{copy.privacy.text}</p>
          </div>
          <DataDiagram locale={locale} />
          <div className="lp-sync">
            <h3 className="lp-sync-title">{copy.privacy.table.caption}</h3>
            {[
              { title: copy.privacy.table.synced, items: copy.privacy.table.syncedItems },
              { title: copy.privacy.table.webOnly, items: copy.privacy.table.webOnlyItems },
              { title: copy.privacy.table.local, items: copy.privacy.table.localItems },
            ].map(({ title, items }) => (
              <div key={title} className="lp-sync-col">
                <p className="lp-sync-head">{title}</p>
                <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            ))}
          </div>
          <p className="lp-more"><a href={repoFile('PRIVACY.md')}>{copy.privacy.source}</a></p>
          <div className="lp-how-agents">
            <div className="lp-copy">
              <Head title={copy.agents.head.title} rest={copy.agents.head.rest} />
              <p className="lp-body">{copy.agents.text}</p>
            </div>
            <Shot label={copy.agents.figure} caption={copy.exampleData} className="lp-shot--agents">
              <AgentFragment locale={locale} />
            </Shot>
          </div>
        </section>
      </main>
      <SiteFooter locale={locale} otherHref={`/${other}/how-it-works`} />
    </>
  );
}
