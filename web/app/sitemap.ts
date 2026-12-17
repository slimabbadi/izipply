import type { MetadataRoute } from 'next';
import { absoluteSiteUrl } from '@/lib/site';

// SITE_URL is read when the container starts, so this cannot be prerendered at build time.
export const dynamic = 'force-dynamic';

/** The public pages, each listing its translations as language alternatives. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages = [
    { path: '', priority: 1 },
    { path: '/how-it-works', priority: 0.7 },
    { path: '/demo', priority: 0.7 },
  ];
  return pages.flatMap(({ path, priority }) => {
    const de = absoluteSiteUrl(`/de${path}`);
    const en = absoluteSiteUrl(`/en${path}`);
    // A sitemap must be absolute, so without SITE_URL there is nothing valid to emit.
    if (!de || !en) return [];
    const languages = { de, en, 'x-default': en };
    return [
      { url: en, changeFrequency: 'monthly' as const, priority, alternates: { languages } },
      { url: de, changeFrequency: 'monthly' as const, priority, alternates: { languages } },
    ];
  });
}
