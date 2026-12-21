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

/**
 * The header on every public page. `otherHref` is this page in the other language. The section
 * links point at the landing page's anchors: in place there, through the landing page elsewhere.
 */
export function SiteHeader({ locale, otherHref, sections }: { locale: WaitlistLocale; otherHref: string; sections?: boolean }) {
  const copy = COPY[locale];
  const anchor = (id: string) => (sections ? `#${id}` : `/${locale}#${id}`);
  return (
    <header className="lp-header">
      <a className="lp-skip" href="#content">{copy.skip}</a>
      <div className="lp-header-row">
        <Link href={`/${locale}`} className="lp-brand" aria-label={copy.home}>
          <Wordmark />
        </Link>
        <nav className="lp-nav" aria-label={copy.nav.label}>
          <a className="lp-nav-link lp-wide-only" href={anchor('try')}>{copy.nav.dashboard}</a>
          <Link className="lp-nav-link lp-wide-only" href={`/${locale}/how-it-works`}>{copy.nav.how}</Link>
          <a className="lp-nav-link lp-wide-only" href={anchor('privacy')}>{copy.nav.privacy}</a>
          <a className="lp-nav-link lp-wide-only" href={anchor('hosting')}>{copy.nav.selfHost}</a>
          <a className="lp-nav-link lp-wide-only" href={anchor('install')}>{copy.nav.install}</a>
          <Link
            href={otherHref}
            className="lp-nav-link lp-lang"
            lang={copy.other.locale}
            hrefLang={copy.other.locale}
            title={copy.other.label}
            aria-label={copy.other.label}
          >
            {copy.other.short}
          </Link>
          <a className="btn lp-header-cta" href={REPO_URL}>{copy.cta}</a>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter({ locale, otherHref }: { locale: WaitlistLocale; otherHref: string }) {
  const copy = COPY[locale];
  return (
    <footer className="lp-footer" aria-label={copy.footer.label}>
      <div className="lp-footer-row">
        <Link href={`/${locale}`} className="lp-brand" aria-label={copy.home}>
          <Wordmark />
        </Link>
        <ul className="lp-footer-links">
          <li><Link href={`/${locale}/how-it-works`}>{copy.nav.how}</Link></li>
          <li><a href={REPO_URL}>{copy.footer.source}</a></li>
          <li><a href={`${REPO_URL}/blob/master/LICENSE`}>{copy.footer.licence}</a></li>
          <li><Link href={legalPath(locale, 'privacy')}>{copy.footer.privacy}</Link></li>
          <li><Link href={legalPath(locale, 'imprint')}>{copy.footer.imprint}</Link></li>
          <li>
            <Link href={otherHref} lang={copy.other.locale} hrefLang={copy.other.locale}>{copy.other.name}</Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
