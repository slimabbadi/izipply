import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { APP_TITLE, siteUrl } from '@/lib/site';
import { RootDocument } from '../../root-document';
import { isLocale } from './copy';
import '../site-entry.css';
import { SiteMotion } from './motion';
import './site.css';

// These pages are public: no owner check here, and they read nothing from the database.
// They are cached as ISR pages so a CDN can serve them from the edge. Hosted builds know SITE_URL
// and prerender both locales; self-hosted images set SITE_URL when the container starts, so their
// first request renders with the runtime URL and fills the cache.
export const revalidate = 3600;

export function generateStaticParams() {
  return process.env.SITE_URL?.trim() ? [{ locale: 'en' }, { locale: 'de' }] : [];
}

export const viewport: Viewport = { themeColor: '#0e0d12', colorScheme: 'dark' };

// The app's root layout asks search engines to stay away; these pages are meant to be found.
// A dynamic segment above a root layout is the supported way to put the locale on `<html lang>`.
export async function generateMetadata(): Promise<Metadata> {
  const base = siteUrl();
  return {
    metadataBase: base,
    title: APP_TITLE,
  };
}

export default async function SiteLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <RootDocument lang={locale}>
      <div className="site">{children}</div>
      <SiteMotion />
    </RootDocument>
  );
}
