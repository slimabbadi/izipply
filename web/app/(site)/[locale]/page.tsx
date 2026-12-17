import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { absoluteSiteUrl, DEMO_URL, isLandingOnly, REPO_URL, repoFile, SITE_NAME, webAnalyticsToken } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';
import { GithubCta, SiteFooter, SiteHeader } from './chrome';
import { COPY, isLocale, type Head } from './copy';
import { OverviewDiagram, PrivacySummary } from './diagrams';
import { AgentFragment, Shot } from './fragments';
import { HeroHome } from './hero-home';
import { AutofillLoop, BoardMoveLoop } from './loops';
import { ReplyLoop } from './reply-loop';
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
        ? { images: [{ url: image, width: 1200, height: 630, alt: meta.ogAlt }] }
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
function structuredData(locale: WaitlistLocale): string {
  const copy = COPY[locale];
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Chrome, Edge, Brave',
    description: copy.meta.description,
    url: absoluteSiteUrl(`/${locale}`),
    inLanguage: locale,
    isAccessibleForFree: true,
    license: 'https://www.gnu.org/licenses/agpl-3.0.html',
    codeRepository: REPO_URL,
    featureList: copy.featureList,
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** The section heading: a statement in white, then the sentence that explains it in grey. */
function Heading({ id, head, level = 2 }: { id: string; head: Head; level?: 2 | 3 }) {
  const Tag = level === 2 ? 'h2' : 'h3';
  return (
    <Tag id={id} className={level === 2 ? 'lp-h2' : 'lp-h3'}>
      {head.title} <span>{head.rest}</span>
    </Tag>
  );
}

/** A section's mark: one of the glass tiles. Decorative, so it has no text alternative. */
function Tile({ name }: { name: 'autofill' | 'board' | 'inbox' | 'agent' | 'privacy' }) {
  return <img className="lp-tile" src={`/site/tile-${name}.webp`} width={88} height={88} alt="" loading="lazy" decoding="async" />;
}

/** Text with `code` in backticks. */
function WithCode({ text }: { text: string }) {
  return text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>));
}

const HERO_SRCSET = '/site/hero-object-720.webp 720w, /site/hero-object-1440.webp 1440w';
const HERO_SIZES = '(min-width: 1200px) 520px, 42vw';
const HERO_MEDIA = '(min-width: 960px)';
/** A transparent pixel: phones get the Home components instead of the hero picture and download nothing for it. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export default async function Landing({ params }: PageProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];
  const other = copy.other.locale;
  const analyticsToken = webAnalyticsToken();

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData(locale) }} />
      {analyticsToken && (
        <script defer src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon={JSON.stringify({ token: analyticsToken })} />
      )}
      {/* React hoists this into <head>. Only wide screens show the picture, so only they fetch it. */}
      <link rel="preload" as="image" imageSrcSet={HERO_SRCSET} imageSizes={HERO_SIZES} media={HERO_MEDIA} fetchPriority="high" />
      {/* The hero's backdrop (9 KB) is its largest paint, and CSS alone would find it late. */}
      <link rel="preload" as="image" href="/site/hero-backdrop.webp" type="image/webp" fetchPriority="high" />
      <SiteHeader locale={locale} otherHref={`/${other}`} sections />

      <main id="content">
        <section className="lp-hero" aria-labelledby="hero-title">
          <div className="lp-wrap lp-hero-grid">
            <div className="lp-hero-text">
              <h1 id="hero-title">
                {/* Each sentence starts its own line; long ones still wrap on phones. */}
                {copy.hero.title.split(/(?<=\.)\s+/).map((sentence, i) => (
                  <Fragment key={sentence}>
                    {i > 0 && ' '}
                    <span className="lp-line">{sentence}</span>
                  </Fragment>
                ))}
              </h1>
              <p className="lp-lede">{copy.hero.lede}</p>
              <div className="lp-actions">
                <GithubCta locale={locale} />
                <a className="lp-ghost" href={DEMO_URL}>{copy.hero.demo}</a>
                <Link className="lp-ghost" href={`/${locale}/how-it-works`}>{copy.hero.secondary}</Link>
              </div>
              <p className="lp-note">{copy.hero.note}</p>
            </div>
            <picture className="lp-hero-art">
              <source media={HERO_MEDIA} srcSet={HERO_SRCSET} sizes={HERO_SIZES} />
              <img src={BLANK} width={720} height={540} alt="" fetchPriority="high" decoding="async" />
            </picture>
          </div>
        </section>

        <section id="demo-preview" className="lp-section lp-demo-section" aria-labelledby="demo-preview-title">
          <div className="lp-wrap">
            <div className="lp-demo-head">
              <Heading id="demo-preview-title" head={copy.demo.head} />
              <p className="lp-body">{copy.demo.text}</p>
            </div>
            <div className="lp-media-stage">
              <Shot interactive label={copy.demo.figure} caption={copy.exampleData} className="lp-shot--hero">
                <HeroHome locale={locale} />
              </Shot>
            </div>
            <p className="lp-demo-cta">
              <a className="lp-ghost" href={DEMO_URL}>{copy.demo.cta}</a>
            </p>
          </div>
        </section>

        <section id="how" className="lp-section" aria-labelledby="how-title">
          <div className="lp-wrap">
            <div className="lp-split">
              <div className="lp-copy">
                <Tile name="inbox" />
                <Heading id="how-title" head={copy.loop.head} />
                <p className="lp-body">{copy.homeCopy.howText}</p>
              </div>
              <ReplyLoop locale={locale} />
            </div>
            <div className="lp-dgm-stack">
              <OverviewDiagram locale={locale} />
            </div>
            <p className="lp-more">
              <Link href={`/${locale}/how-it-works`}>{copy.homeCopy.howLink}</Link>
            </p>
          </div>
        </section>

        <section id="forms" className="lp-section" aria-labelledby="forms-title">
          <div className="lp-wrap">
            <div className="lp-split lp-media-split">
              <div className="lp-copy">
                <Tile name="autofill" />
                <Heading id="forms-title" head={copy.forms.head} />
                <p className="lp-body">{copy.homeCopy.formsText}</p>
              </div>
              <AutofillLoop locale={locale} />
            </div>
          </div>
        </section>

        <section id="board" className="lp-section" aria-labelledby="board-title">
          <div className="lp-wrap">
            <div className="lp-split lp-media-split">
              <div className="lp-copy">
                <Tile name="board" />
                <Heading id="board-title" head={copy.board.head} />
                <p className="lp-body">{copy.homeCopy.boardText}</p>
              </div>
              <BoardMoveLoop locale={locale} />
            </div>
          </div>
        </section>

        <section id="privacy" className="lp-section" aria-labelledby="privacy-title">
          <div className="lp-wrap">
            <div className="lp-split lp-media-split">
              <div className="lp-copy">
                <Tile name="privacy" />
                <Heading id="privacy-title" head={copy.privacy.head} />
                <p className="lp-body">{copy.homeCopy.privacyText}</p>
                <p className="lp-more"><a href={repoFile('PRIVACY.md')}>{copy.privacy.source}</a></p>
              </div>
              <PrivacySummary locale={locale} />
            </div>

            <div className="lp-split lp-media-split lp-agents-block">
              <div className="lp-copy">
                <Tile name="agent" />
                <Heading id="agents-title" head={copy.agents.head} level={3} />
                <p className="lp-body">{copy.homeCopy.agentsText}</p>
              </div>
              <Shot label={copy.agents.figure} caption={copy.exampleData} className="lp-shot--agents">
                <AgentFragment locale={locale} />
              </Shot>
            </div>
          </div>
        </section>

        <section id="self-host" className="lp-section" aria-labelledby="self-host-title">
          <div className="lp-wrap lp-split">
            <div className="lp-copy">
              <Heading id="self-host-title" head={copy.selfHost.head} />
              <p className="lp-body">{copy.homeCopy.selfHostText}</p>
              <p className="lp-links">
                <a href={repoFile('web/DEPLOY.md')}>{copy.selfHost.guide}</a>
                <a href={REPO_URL}>{copy.selfHost.source}</a>
              </p>
            </div>
            <div className="lp-terminal" role="group" aria-label={copy.selfHost.terminal}>
              <div className="lp-terminal-bar" aria-hidden="true"><i /><i /><i /></div>
              <pre tabIndex={0}><code>
                <span className="lp-cmd">git clone {REPO_URL}.git</span>
                <span className="lp-cmd">cd izipply</span>
                <span className="lp-cmd">install -m 600 web/.env.example .env</span>
                <span className="lp-comment">{copy.selfHost.comment}</span>
                <span className="lp-cmd">docker compose -f docker-compose.prod.yml up -d</span>
              </code></pre>
            </div>
          </div>
          <div className="lp-wrap lp-split lp-install">
            <div>
              <h3 className="lp-h3">{copy.selfHost.install.title}</h3>
              <ol className="lp-steps">
                {copy.selfHost.install.steps.map((step) => <li key={step}><span><WithCode text={step} /></span></li>)}
              </ol>
              <p className="lp-note">{copy.selfHost.install.note}</p>
            </div>
            {!isLandingOnly() && (
              <details className="lp-cloud">
                <summary>{copy.selfHost.cloud.summary}</summary>
                <p>{copy.selfHost.cloud.text}</p>
                <WaitlistForm locale={locale} copy={copy.form} />
              </details>
            )}
          </div>
        </section>

        <section className="lp-close" aria-labelledby="close-title">
          <div className="lp-wrap">
            <h2 id="close-title">{copy.close.title}</h2>
            <GithubCta locale={locale} />
          </div>
        </section>
      </main>

      <SiteFooter locale={locale} otherHref={`/${other}`} />
    </>
  );
}
