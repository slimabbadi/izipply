import type { MetadataRoute } from 'next';
import { absoluteSiteUrl } from '@/lib/site';

// SITE_URL is read when the container starts, so this cannot be prerendered at build time.
export const dynamic = 'force-dynamic';

/** The two public pages, each listing the other as its language alternative. */
export default function sitemap(): MetadataRoute.Sitemap {
  const de = absoluteSiteUrl('/de');
  const en = absoluteSiteUrl('/en');
  // A sitemap must be absolute, so without SITE_URL there is nothing valid to emit.
  if (!de || !en) return [];
  const languages = { de, en, 'x-default': en };
  return [
    { url: en, changeFrequency: 'monthly', priority: 1, alternates: { languages } },
    { url: de, changeFrequency: 'monthly', priority: 1, alternates: { languages } },
  ];
}
