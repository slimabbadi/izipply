import { AppWindow, ArrowUpRight, Check, Mail, Server, type LucideIcon } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { absoluteSiteUrl, DEMO_URL, isLandingOnly, REPO_URL, repoFile, SITE_NAME, webAnalyticsToken } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';
import { SiteFooter, SiteHeader } from './chrome';
import { COPY, isLocale } from './copy';
import { LANDING } from './landing-copy';
import { DashboardTour, HeroPreview, Highlights, LandingDemo } from './landing-demo';
import { AgentSuggestions, InstallGuide, OnVisible, Story } from './landing-widgets';
import { WaitlistForm } from './waitlist-form';
import './landing.css';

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

/** The hero's route: the application's path from filled form to interview, drawn as fading parallel lines. */
function Route() {
  const lines = Array.from({ length: 13 }, (_, i) => i);
  return (
    <svg className="ln-route" aria-hidden="true" viewBox="0 0 1450 235" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id="ln-route">
          <stop stopColor="var(--s-filled)" />
          <stop offset=".24" stopColor="var(--s-applied)" />
          <stop offset=".45" stopColor="var(--accent)" />
          <stop offset=".9" stopColor="var(--s-offer)" />
        </linearGradient>
      </defs>
      {lines.map((i) => {
        const d = i * 4;
        const e = i * 3;
        return (
          <path
            key={i}
            d={`M-20 ${80 + d} C 170 ${80 + d} 160 ${166 + e} 340 ${166 + e} S 520 ${38 + d} 720 ${38 + d} H1450`}
            stroke="url(#ln-route)"
            strokeWidth={i ? 1 : 1.6}
            opacity={i ? 0.22 - i * 0.014 : 0.85}
          />
        );
      })}
      {([[95, 93, 'filled'], [340, 166, 'applied'], [579, 65, 'interviewing']] as const).map(([cx, cy, status]) => (
        <g key={status}>
          <circle cx={cx} cy={cy} r="8" fill="var(--bg)" stroke={`var(--s-${status})`} strokeWidth="2" />
          <circle cx={cx} cy={cy} r="3" fill={`var(--s-${status})`} />
        </g>
      ))}
    </svg>
  );
}

/** The data-flow diagram's icons: a browser window, a server, a letter. */
/** Lucide icons for the three places your data can live, drawn at 36px with a 2px rendered stroke to match the 500-weight headings. */
const NODE_ICONS = [AppWindow, Server, Mail];
const NodeIcon = ({ icon: Glyph }: { icon: LucideIcon }) => <Glyph className="icon" size={36} strokeWidth={2} absoluteStrokeWidth aria-hidden="true" />;

export default async function Landing({ params }: PageProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];
  const page = LANDING[locale];
  const other = copy.other.locale;
  const analyticsToken = webAnalyticsToken();

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData(locale) }} />
      {analyticsToken && (
        <script defer src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon={JSON.stringify({ token: analyticsToken })} />
      )}
      <SiteHeader locale={locale} otherHref={`/${other}`} sections />

      <main id="content" tabIndex={-1}>
        <LandingDemo copy={page}>
          <section className="ln-hero" aria-labelledby="hero-title">
            <Route />
            <div className="ln-hero-grid">
              <div className="ln-hero-text">
                <h1 id="hero-title">{page.hero.title[0]}<br />{page.hero.title[1]}</h1>
                <p className="ln-hero-lede">{page.hero.lede}</p>
                <div className="ln-actions">
                  <a className="btn primary ln-cta" href={REPO_URL}>{copy.cta}</a>
                  <a className="btn ln-cta" href={DEMO_URL} target="_blank" rel="noopener noreferrer">{page.hero.demo}<ArrowUpRight className="icon" size={16} aria-hidden="true" /></a>
                </div>
                <p className="ln-hero-note">
                  {page.hero.note}<br />
                  <a href="#install">{page.hero.build}</a> {page.hero.browsers}
                </p>
              </div>
              <HeroPreview />
            </div>
          </section>

          <section id="try" className="ln-section" aria-labelledby="try-title">
            <div className="ln-section-head">
              <div>
                <h2 id="try-title" className="ln-title">{page.tour.title}</h2>
                <p className="ln-lede">{page.tour.text}</p>
              </div>
              <a className="ln-link" href={DEMO_URL} target="_blank" rel="noopener noreferrer">{page.tour.full}<ArrowUpRight className="icon" size={16} aria-hidden="true" /></a>
            </div>
            <DashboardTour />
          </section>

          <section id="discover" className="ln-band" aria-labelledby="discover-title">
            <div className="ln-discover">
              <Highlights />
              <div>
                <h2 id="discover-title" className="ln-title ln-title--m">{page.highlights.title[0]}<br />{page.highlights.title[1]}</h2>
                <p className="ln-lede ln-discover-lede">{page.highlights.lede}</p>
                <p className="ln-discover-text">{page.highlights.similar}</p>
                <p className="ln-small ln-discover-compare">{page.highlights.compare}</p>
                <a className="ln-link" href="#story">{page.highlights.try} ↓</a>
              </div>
            </div>
          </section>
        </LandingDemo>

        <section id="story" className="ln-section ln-story-section" aria-labelledby="story-title">
          <h2 id="story-title" className="ln-title">{page.story.title}</h2>
          <p className="ln-lede ln-story-lede">{page.story.text}</p>
          <Story copy={page.story} statuses={page.statuses} />
        </section>

        <section id="privacy" className="ln-band" aria-labelledby="privacy-title">
          <div className="ln-band-inner">
            <h2 id="privacy-title" className="ln-title ln-title--s ln-center">{page.data.title}</h2>
            <OnVisible className="ln-flow">
              {page.data.nodes.map((node, i) => (
                <div key={node.name} className="ln-flow-step">
                  {i > 0 && (
                    <div className="ln-flow-edge">
                      <svg aria-hidden="true" viewBox="0 0 130 22" fill="none" strokeWidth="1.6">
                        <path className="ln-flow-dash" d={i === 1 ? 'M6 11H124' : 'M124 11H6'} />
                        <path d={i === 1 ? 'M14 4l-8 7 8 7 M116 4l8 7-8 7' : 'M14 4l-8 7 8 7'} />
                      </svg>
                      {i === 1 ? page.data.sync : page.data.readOnly}
                    </div>
                  )}
                  <div className="ln-flow-node">
                    <NodeIcon icon={NODE_ICONS[i]!} />
                    <h3>{node.name}</h3>
                    <p>{node.text}</p>
                  </div>
                </div>
              ))}
            </OnVisible>
            <div className="ln-flow-foot">
              <p>{page.data.note}</p>
              <a className="ln-link" href={repoFile('PRIVACY.md')}>{page.data.policy}<ArrowUpRight className="icon" size={16} aria-hidden="true" /></a>
            </div>
          </div>
        </section>

        <section id="hosting" className="ln-section" aria-labelledby="hosting-title">
          <h2 id="hosting-title" className="ln-title ln-title--s">{page.hosting.title}</h2>
          <div className="ln-plans">
            {page.hosting.plans.map((plan, i) => (
              <div key={plan.title} className="ln-plan">
                <h3>{plan.title}</h3>
                <p>{plan.text}</p>
                <ul>
                  {plan.items.map((item) => <li key={item}><Check className="icon" size={16} aria-hidden="true" />{item}</li>)}
                </ul>
                {i === 0
                  ? <a className="ln-link" href="#install">{plan.link} ↓</a>
                  : <a className="ln-link" href={repoFile('web/DEPLOY.md')}>{plan.link}<ArrowUpRight className="icon" size={16} aria-hidden="true" /></a>}
              </div>
            ))}
          </div>
          <div className="ln-agent-band">
            <div>
              <h3>{page.agents.title[0]}<br />{page.agents.title[1]}</h3>
              <p>{page.agents.text}</p>
            </div>
            <AgentSuggestions copy={page.agents} />
          </div>
        </section>

        <section id="install" className="ln-band" aria-labelledby="install-title">
          <div className="ln-band-inner">
            <div className="ln-section-head ln-install-head">
              <h2 id="install-title" className="ln-title ln-title--s">{page.install.title}</h2>
              <a className="btn ln-cta" href={REPO_URL}>{copy.cta}</a>
            </div>
            <p className="ln-lede ln-install-lede">{page.install.text}</p>
            <InstallGuide copy={page.install} agentHref={repoFile('SETUP-AGENT.md')} />
            {!isLandingOnly() && (
              <details className="lp-cloud">
                <summary>{copy.cloud.summary}</summary>
                <p>{copy.cloud.text}</p>
                <WaitlistForm locale={locale} copy={copy.form} />
              </details>
            )}
          </div>
        </section>
      </main>

      <SiteFooter locale={locale} otherHref={`/${other}`} />
    </>
  );
}
