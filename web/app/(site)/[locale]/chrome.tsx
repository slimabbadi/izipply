import Link from 'next/link';
import { Lockup } from '@shared-ui/brand';
import { REPO_URL } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';
import { legalPath } from './legal-paths';

/**
 * The approved Nest lockup, used wherever the public site shows the brand (header, footer and
 * product picture).
 */
export function Wordmark() {
  return <Lockup className="lp-lockup" />;
}

/** The repository link styled as the page's one primary action. */
export function GithubCta({ locale, className = '' }: { locale: WaitlistLocale; className?: string }) {
  return (
    <a className={`lp-cta ${className}`} href={REPO_URL}>
      <GithubIcon />
      {COPY[locale].cta}
    </a>
  );
}

export function GithubIcon() {
  return (
    <svg className="lp-gh" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}

/**
 * The header on every public page. `otherHref` is this page in the other language; `sections`
 * points Self-host at the landing page's in-page anchor, which only the landing page has.
 */
export function SiteHeader({ locale, otherHref, sections }: { locale: WaitlistLocale; otherHref: string; sections?: boolean }) {
  const copy = COPY[locale];
  return (
    <header className="lp-header">
      <a className="lp-skip" href="#content">{copy.skip}</a>
      <div className="lp-wrap lp-header-row">
        <Link href={`/${locale}`} className="lp-brand" aria-label={copy.home}>
          <Wordmark />
        </Link>
        <nav className="lp-nav" aria-label={copy.nav.label}>
          <Link className="lp-nav-link lp-wide-only" href={`/${locale}/how-it-works`}>{copy.nav.how}</Link>
          <a className="lp-nav-link lp-wide-only" href={sections ? '#self-host' : `/${locale}#self-host`}>{copy.nav.selfHost}</a>
          <Link href={`/${locale}/demo`} className="lp-nav-link">{copy.nav.demo}</Link>
          <Link
            href={otherHref}
            className="lp-nav-link lp-lang"
            lang={copy.other.locale}
            hrefLang={copy.other.locale}
            title={copy.other.label}
          >
            {copy.other.name}
          </Link>
          <GithubCta locale={locale} className="lp-cta--sm" />
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter({ locale, otherHref }: { locale: WaitlistLocale; otherHref: string }) {
  const copy = COPY[locale];
  return (
    <footer className="lp-footer" aria-label={copy.footer.label}>
      <div className="lp-wrap lp-footer-row">
        <Link href={`/${locale}`} className="lp-brand lp-brand--quiet" aria-label={copy.home}>
          <Wordmark />
        </Link>
        <ul className="lp-footer-links">
          <li><Link href={`/${locale}/how-it-works`}>{copy.nav.how}</Link></li>
          <li><a href={REPO_URL}>{copy.footer.source}</a></li>
          <li><a href={`${REPO_URL}/blob/master/LICENSE`}>{copy.footer.licence}</a></li>
          <li><Link href={legalPath(locale, 'imprint')}>{copy.footer.imprint}</Link></li>
          <li><Link href={legalPath(locale, 'privacy')}>{copy.footer.privacy}</Link></li>
          <li>
            <Link href={otherHref} lang={copy.other.locale} hrefLang={copy.other.locale}>{copy.other.name}</Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
