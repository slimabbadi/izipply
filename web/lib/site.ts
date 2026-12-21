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

export function webAnalyticsToken(): string | undefined {
  const token = process.env.CLOUDFLARE_WEB_ANALYTICS_TOKEN?.trim();
  return token && /^[a-f0-9]{32}$/i.test(token) ? token : undefined;
}

export function isLandingOnly(): boolean {
  return process.env.SITE_LANDING_ONLY === '1';
}

export function vercelAnalyticsSite(): 'landing' | 'demo' | undefined {
  if (process.env.VERCEL_ENV !== 'production') return undefined;
  if (isLandingOnly()) return 'landing';
  if (process.env.JOBFILL_DEMO === '1') return 'demo';
}

/** The wordmark. Lowercase everywhere, even at the start of a sentence or in a title. */
export const SITE_NAME = 'izipply';

/** The title every non-landing page inherits: `%s – izipply`. */
export const APP_TITLE = { default: SITE_NAME, template: `%s – ${SITE_NAME}` } as const;

/** The private app, its sign-in page and the global 404 stay out of search indexes. */
export const PRIVATE_ROBOTS = { index: false, follow: false } as const;

/** The public demo: the real app with example data, hosted at its own address. */
export const DEMO_URL = 'https://demo.izipply.com';

/** The public repository: the page's main action, the source and the docs all point here. */
export const REPO_URL = 'https://github.com/slimabbadi/izipply';

/** A file in the repository on its default branch. */
export const repoFile = (path: string) => `${REPO_URL}/blob/master/${path}`;
