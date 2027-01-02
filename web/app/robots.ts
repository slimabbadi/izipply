import type { MetadataRoute } from 'next';
import { isDemoMode } from '@/lib/demo/mode';
import { absoluteSiteUrl } from '@/lib/site';

// SITE_URL is read when the container starts, so this cannot be prerendered at build time.
export const dynamic = 'force-dynamic';

/** The private app, its sign-in page and everything behind the API. */
const PRIVATE = ['/api/', '/sign-in', '/board', '/desk', '/jobs', '/settings', '/analytics', '/trash'];

export default function robots(): MetadataRoute.Robots {
  // Crawlers would each create a visitor schema in the demo; keep every crawler out.
  if (isDemoMode()) return { rules: { userAgent: '*', disallow: '/' } };
  const sitemap = absoluteSiteUrl('/sitemap.xml');
  return {
    rules: { userAgent: '*', allow: '/', disallow: PRIVATE },
    // A sitemap must be absolute. Without SITE_URL there is no address to point at, so it is left out.
    ...(sitemap ? { sitemap } : {}),
  };
}
