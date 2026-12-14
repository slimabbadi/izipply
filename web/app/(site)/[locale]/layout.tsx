import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { APP_TITLE, siteUrl } from '@/lib/site';
import { RootDocument } from '../../root-document';
import { isLocale } from './copy';
import './site.css';

// These pages are public: no owner check here, and they read nothing from the database.
// They render per request so SITE_URL, set when the container starts, reaches the hreflang links.
export const dynamic = 'force-dynamic';

export const viewport: Viewport = { themeColor: '#08090a', colorScheme: 'dark' };

// The app's root layout asks search engines to stay away; these pages are meant to be found.
// A dynamic segment above a root layout is the supported way to put the locale on `<html lang>`.
export async function generateMetadata(): Promise<Metadata> {
  const base = siteUrl();
  return {
    metadataBase: base,
    title: APP_TITLE,
    robots: { index: true, follow: true },
  };
}

export default async function SiteLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <RootDocument lang={locale}>
      <div className="site">{children}</div>
    </RootDocument>
  );
}
