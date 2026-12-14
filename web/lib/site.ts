/**
 * The public address of the site, set when the container starts. Everything the site emits as an
 * absolute URL (canonical, hreflang, Open Graph, sitemap) is built from it; without it those fields
 * are left out rather than pointed at a guessed domain.
 */
export function siteUrl(): URL | undefined {
  const value = process.env.SITE_URL?.trim();
  return value ? new URL(value) : undefined;
}

/** `path` as an absolute URL, or `undefined` when SITE_URL is not set. */
export function absoluteSiteUrl(path: string): string | undefined {
  const base = siteUrl();
  return base ? new URL(path, base).href : undefined;
}

/** The wordmark. Lowercase everywhere, even at the start of a sentence or in a title. */
export const SITE_NAME = 'izipply';

/** The title every non-landing page inherits: `%s – izipply`. */
export const APP_TITLE = { default: SITE_NAME, template: `%s – ${SITE_NAME}` } as const;

/** The private app, its sign-in page and the global 404 stay out of search indexes. */
export const PRIVATE_ROBOTS = { index: false, follow: false } as const;
