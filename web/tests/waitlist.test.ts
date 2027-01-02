import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { metadata as appMetadata, viewport as appViewport } from '@/app/(app)/layout';
import { metadata as signInMetadata } from '@/app/(app)/sign-in/page';
import { joinWaitlistAction } from '@/app/(site)/[locale]/actions';
import { COPY, TESTED_SYSTEMS } from '@/app/(site)/[locale]/copy';
import { LANDING } from '@/app/(site)/[locale]/landing-copy';
import { DataDiagram, FillDiagram, RepliesDiagram } from '@/app/(site)/[locale]/diagrams';
import HowItWorksPage, { generateMetadata as howMetadata } from '@/app/(site)/[locale]/how-it-works/page';
import SiteLayout, { generateMetadata as siteMetadata } from '@/app/(site)/[locale]/layout';
import LegalRoute from '@/app/(site)/[locale]/[legal]/page';
import Landing, { generateMetadata as landingMetadata } from '@/app/(site)/[locale]/page';
import { metadata as notFoundMetadata } from '@/app/global-not-found';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { proxy } from '@/proxy';
import * as schema from '@/lib/db/schema';
import { createRateLimiter } from '@/lib/rate-limit';
import { DEMO_URL, PRIVATE_ROBOTS, SITE_NAME } from '@/lib/site';
import { CONSENT_VERSION, signupLimiter, waitlistInput, type WaitlistState } from '@/lib/waitlist';
import { freshDb } from './pglite';
import { hasDemoCta } from '@shared/site-cta';

/** Literal text inside a RegExp: a URL's dots and the copy's punctuation match only themselves. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const { getDb, getHeaders, viewer, requireOwner } = vi.hoisted(() => ({
  getDb: vi.fn(),
  getHeaders: vi.fn(),
  viewer: vi.fn(),
  requireOwner: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner }));
vi.mock('next/headers', () => ({ headers: getHeaders }));
// The hero renders the real Home widgets from web/components; outside Next's app router their list
// hook needs the router's search params and pathname.
vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return {
    ...actual,
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => '/en',
    useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  };
});

const { memory, db } = freshDb();
afterAll(() => memory.close());
beforeEach(async () => {
  getDb.mockReturnValue(db);
  getHeaders.mockResolvedValue(new Headers({ 'cf-connecting-ip': '203.0.113.7' }));
  signupLimiter.reset();
  await db.delete(schema.waitlistSignups);
});

const idle: WaitlistState = { status: 'idle' };
function submit(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries({ locale: 'de', consent: 'on', ...fields })) form.set(name, value);
  return joinWaitlistAction(idle, form);
}
const rows = () => db.select().from(schema.waitlistSignups);

it('stores a trimmed, lowercased address with its language and consent version', async () => {
  expect(await submit({ email: '  Max.Mustermann@Example.DE ', locale: 'de' })).toEqual({ status: 'done' });
  const [row] = await rows();
  expect(row).toMatchObject({ email: 'max.mustermann@example.de', locale: 'de', consentVersion: CONSENT_VERSION, confirmedAt: null });
  expect(row.createdAt).toBeInstanceOf(Date);
});

it('accepts addresses with umlauts', async () => {
  expect(await submit({ email: 'jürgen@bürger.de' })).toEqual({ status: 'done' });
  expect((await rows())[0].email).toBe('jürgen@bürger.de');
});

it('treats composed and decomposed umlauts as the same address', async () => {
  await submit({ email: 'ju\u0308rgen@example.de' });
  await submit({ email: 'jürgen@example.de' });
  expect((await rows()).map((row) => row.email)).toEqual(['jürgen@example.de']);
});

it('answers a repeat sign-up like a new one and keeps the first entry', async () => {
  const first = await submit({ email: 'a@example.com', locale: 'en' });
  const second = await submit({ email: ' A@EXAMPLE.com', locale: 'de' });
  expect(second).toEqual(first);
  const stored = await rows();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ email: 'a@example.com', locale: 'en' });
});

it('drops a filled honeypot without storing anything or answering differently', async () => {
  const honest = await submit({ email: 'real@example.com' });
  const bot = await submit({ email: 'bot@example.com', website: 'https://spam.example' });
  expect(bot).toEqual(honest);
  expect((await rows()).map((row) => row.email)).toEqual(['real@example.com']);
});

it('rejects input that is not valid and stores nothing', async () => {
  expect(await submit({ email: 'not-an-address' })).toEqual({ status: 'error', code: 'email', email: 'not-an-address', consent: true });
  for (const email of ['', 'a@b', 'a@example.', 'a\u200b@example.com', 'a\u0000@example.de', '<x>"@example.com']) {
    signupLimiter.reset();
    expect(await submit({ email })).toMatchObject({ code: 'email' });
  }
  expect(await submit({ email: 'a@example.com', consent: 'off' })).toMatchObject({ code: 'consent', email: 'a@example.com' });
  expect(await submit({ email: 'a@example.com', locale: 'fr' })).toMatchObject({ code: 'failed' });
  expect(await rows()).toHaveLength(0);
});

it('allows addresses up to 254 characters', () => {
  const longest = `${'a'.repeat(64)}@${'b'.repeat(186)}.de`;
  expect(waitlistInput.safeParse({ email: longest, locale: 'de', consent: true }).success).toBe(true);
  expect(waitlistInput.safeParse({ email: `b${longest}`, locale: 'de', consent: true }).success).toBe(false);
});

it('reports a database failure to the operator, not the caller, and stores nothing', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb.mockReturnValue({ insert: () => { throw new Error('connection refused'); } });
  expect(await submit({ email: 'a@example.com' })).toEqual({ status: 'error', code: 'failed', email: 'a@example.com', consent: true });
  expect(logged).toHaveBeenCalledWith('Waitlist sign-up failed', expect.any(Error));
  logged.mockRestore();
});

it('limits sign-ups per address of the caller, whatever the email says', async () => {
  for (let i = 0; i < 5; i += 1) expect((await submit({ email: `p${i}@example.com` })).status).toBe('done');
  expect(await submit({ email: 'p6@example.com' })).toMatchObject({ status: 'error', code: 'rate' });
  expect(await rows()).toHaveLength(5);

  getHeaders.mockResolvedValue(new Headers({ 'cf-connecting-ip': '203.0.113.8' }));
  expect((await submit({ email: 'other@example.com' })).status).toBe('done');
});

it('ignores client-set headers other than the configured one', async () => {
  for (let i = 0; i < 5; i += 1) {
    getHeaders.mockResolvedValue(new Headers({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': `198.51.100.${i}` }));
    await submit({ email: `p${i}@example.com` });
  }
  expect(await submit({ email: 'p6@example.com' })).toMatchObject({ code: 'rate' });
});

it('uses the entry the proxy appended when the IP comes from x-forwarded-for', async () => {
  vi.stubEnv('CLIENT_IP_HEADER', 'x-forwarded-for');
  try {
    // The caller controls the first entries; Caddy appends the address it saw last.
    for (let i = 0; i < 5; i += 1) {
      getHeaders.mockResolvedValue(new Headers({ 'x-forwarded-for': `10.0.0.${i}, 198.51.100.9`, 'cf-connecting-ip': `1.1.1.${i}` }));
      expect((await submit({ email: `p${i}@example.com` })).status).toBe('done');
    }
    expect(await submit({ email: 'p6@example.com' })).toMatchObject({ code: 'rate' });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps the limiter bounded however many callers arrive', () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, maxKeys: 3 });
  for (let i = 0; i < 100; i += 1) limiter.allow(`ip-${i}`, 0);
  expect(limiter.size).toBe(3);
  expect(limiter.allow('ip-99', 1)).toBe(true);
  expect(limiter.allow('ip-99', 2)).toBe(false);
  // The window ends, and the key starts again.
  expect(limiter.allow('ip-99', 1001)).toBe(true);
  // Expired keys leave before live ones: ip-97 and ip-98 go, ip-99 keeps its count of one.
  limiter.allow('late', 1002);
  expect(limiter.size).toBe(2);
  expect(limiter.allow('ip-99', 1003)).toBe(true);
  expect(limiter.allow('ip-99', 1004)).toBe(false);
});

it('reports a spent key without counting anything', () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, maxKeys: 3 });
  expect(limiter.exhausted('k', 0)).toBe(false);
  for (let i = 0; i < 20; i += 1) limiter.exhausted('k', 0);
  expect(limiter.size).toBe(0);
  limiter.allow('k', 1);
  expect(limiter.exhausted('k', 2)).toBe(false);
  limiter.allow('k', 3);
  expect(limiter.exhausted('k', 4)).toBe(true);
  expect(limiter.exhausted('k', 1001)).toBe(false);
});

it.each(['en', 'de'] as const)(
  'serves /%s without asking who is signed in or touching the database',
  async (locale) => {
    getDb.mockImplementation(() => { throw new Error('the waitlist page must not read the database'); });
    const params = Promise.resolve({ locale });
    const html = renderToStaticMarkup(
      await SiteLayout({ params, children: await Landing({ params } as Parameters<typeof Landing>[0]) } as Parameters<typeof SiteLayout>[0]),
    );
    const copy = COPY[locale];
    const [first, second] = LANDING[locale].hero.title;
    expect(html).toContain(`lang="${locale}"`);
    // The headline breaks where the design does.
    expect(html).toContain(`<h1 id="hero-title">${first}<br/>${second}</h1>`);
    expect(html).toContain('name="website"');
    expect(html).toContain(`href="/${locale === 'en' ? 'de' : 'en'}"`);
    // The main action goes to the repository, and the footer reaches both legal pages.
    expect(html).toContain('href="https://github.com/slimabbadi/izipply"');
    expect(html).toContain(locale === 'en' ? 'href="/en/imprint"' : 'href="/de/impressum"');
    expect(html).toContain(locale === 'en' ? 'href="/en/privacy"' : 'href="/de/datenschutz"');
    // How it works is in the header nav and the footer; the other header links are this page's sections.
    expect(html).toMatch(new RegExp(`<nav class="lp-nav"[\\s\\S]*?href="/${locale}/how-it-works"[^>]*>${copy.nav.how}</a>`));
    for (const [id, label] of [['try', copy.nav.dashboard], ['privacy', copy.nav.privacy], ['hosting', copy.nav.selfHost], ['install', copy.nav.install]]) {
      expect(html).toContain(`<a class="lp-nav-link lp-wide-only" href="#${id}">${label}</a>`);
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain(`<footer class="lp-footer"`);
    expect(html).toMatch(new RegExp(`<footer[\\s\\S]*?href="/${locale}/how-it-works"`));
    expect(html).toContain(`<nav class="lp-nav" aria-label="${copy.nav.label}"`);
    // The demo opens at its own address in a new tab, from the hero, its picture and the dashboard section.
    expect(html).toMatch(new RegExp(`<div class="ln-actions">[\\s\\S]*?${escapeRegExp(`<a class="btn primary ln-cta" href="${DEMO_URL}" target="_blank" rel="noopener noreferrer">${LANDING[locale].hero.demo}`)}<svg[^>]*lucide-arrow-up-right[^>]*>[\\s\\S]*?</svg></a>`));
    expect(html).toContain(`<a class="ln-preview-link" href="${DEMO_URL}" target="_blank" rel="noopener noreferrer" aria-label="${LANDING[locale].hero.open}">`);
    expect(html).not.toContain(`href="/${locale}/demo"`);
    expect((html.match(/<h1[\s>]/g) ?? []).length).toBe(1);
    const jsonLd = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)?.[1];
    expect(jsonLd).toBeDefined();
    expect(JSON.parse(jsonLd!)).toMatchObject({
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      inLanguage: locale,
      isAccessibleForFree: true,
    });
    expect(JSON.parse(jsonLd!)).not.toHaveProperty('aggregateRating');
    expect(JSON.parse(jsonLd!)).not.toHaveProperty('offers');
    expect(viewer).not.toHaveBeenCalled();
    expect(requireOwner).not.toHaveBeenCalled();
  },
);

it.each(['en', 'de'] as const)('gives /%s the demo call to action the deploy and site watch look for', async (locale) => {
  const params = Promise.resolve({ locale });
  const html = renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0]));
  // scripts/site-watch.mjs checks this after every site deploy and rolls back without it (v0.9.11 did).
  expect(hasDemoCta(html)).toBe(true);
  expect(hasDemoCta(html.replace(/https:\/\/demo\.izipply\.com/g, 'https://example.com'))).toBe(false);
});

it.each(['en', 'de'] as const)('lays out /%s in the design’s order and keeps the hero to the copy, actions and dashboard picture', async (locale) => {
  const params = Promise.resolve({ locale });
  const html = renderToStaticMarkup(
    await SiteLayout({ params, children: await Landing({ params } as Parameters<typeof Landing>[0]) } as Parameters<typeof SiteLayout>[0]),
  );
  const page = LANDING[locale];
  const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '';
  const starts = ['<section class="ln-hero"', 'id="try"', 'id="discover"', 'id="story"', 'id="privacy"', 'id="hosting"', 'id="install"'].map((marker) => main.indexOf(marker));
  expect(starts.every((start) => start > -1)).toBe(true);
  expect(starts).toEqual([...starts].sort((a, b) => a - b));
  const hero = main.slice(starts[0], starts[1]);
  expect(hero).toContain(`<p class="ln-hero-lede">${page.hero.lede}</p>`);
  expect(hero).toContain('class="ln-actions"');
  expect(hero).toContain(page.hero.note);
  expect(hero).toContain('<a href="#install">');
  // The picture is decoration with a link on top: its sample app is hidden from assistive technology and inert.
  expect(hero).toMatch(/<div class="ln-preview-app" aria-hidden="true" inert="">/);
  expect(hero).not.toContain('<h2');
  // Each section's heading names it, and the sample replies are reachable in the second.
  for (const title of [page.tour.title, page.story.title, page.data.title, page.hosting.title, page.install.title]) expect(main).toContain(title);
  expect(main.slice(starts[1], starts[2])).toContain(page.tour.rows[0].subject);
});

it.each([
  ['en', '0123456789abcdef0123456789abcdef', true],
  ['de', '0123456789abcdef0123456789abcdef', true],
  ['en', '', false],
  ['de', 'invalid token', false],
])('renders the analytics beacon on /%s for a valid site token (%s)', async (locale, token, enabled) => {
  vi.stubEnv('CLOUDFLARE_WEB_ANALYTICS_TOKEN', token);
  try {
    const params = Promise.resolve({ locale });
    const html = renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0]));
    expect(html.includes('https://static.cloudflareinsights.com/beacon.min.js')).toBe(enabled);
    expect(html.includes('data-cf-beacon=')).toBe(enabled);
    if (enabled) expect(html).toContain(token);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('serves the landing site without the job app or waitlist in landing-only mode', async () => {
  vi.stubEnv('SITE_LANDING_ONLY', '1');
  try {
    const request = (path: string, method = 'GET') => new NextRequest(`https://izipply.com${path}`, { method });
    const redirect = proxy(request('/?source=example'));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('https://izipply.com/en?source=example');
    expect(proxy(request('/de')).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(request('/de/datenschutz')).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(request('/en/how-it-works')).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(request('/de/how-it-works')).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(request('/en/og')).headers.get('x-middleware-next')).toBe('1');
    // The old demo pages point at the real demo with a permanent redirect.
    for (const path of ['/en/demo', '/de/demo']) {
      const demo = proxy(request(path));
      expect(demo.status, path).toBe(308);
      expect(demo.headers.get('location'), path).toBe(new URL(DEMO_URL).href);
    }
    // The private app's routes and any one-segment address stay hidden in landing-only mode.
    const shown = (path: string) => proxy(request(path)).headers.get('x-middleware-rewrite');
    expect(shown('/en/app')).toBe('https://izipply.com/en/not-found');
    expect(shown('/de/app')).toBe('https://izipply.com/de/not-found');
    expect(shown('/settings?tab=gmail')).toBe('https://izipply.com/en/not-found');
    expect(shown('/board/some-job')).toBe('https://izipply.com/en/not-found');
    await expect(LegalRoute({ params: Promise.resolve({ locale: 'en', legal: 'not-found' }) } as Parameters<typeof LegalRoute>[0]))
      .rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    expect(proxy(request('/api/sync')).status).toBe(404);
    expect(proxy(request('/wp-login.php')).status).toBe(404);
    expect(proxy(request('/manifest.webmanifest')).status).toBe(404);
    expect(proxy(request('/icons/icon-192.png')).headers.get('x-middleware-next')).toBe('1');
    // The private calendar feed belongs to the job app, so landing-only mode hides it too.
    expect(proxy(request(`/api/calendar/${'A'.repeat(43)}.ics`)).status).toBe(404);
    expect(proxy(request(`/api/calendar/${'A'.repeat(43)}.ics`, 'HEAD')).status).toBe(404);
    expect(proxy(request('/en', 'POST')).status).toBe(405);
    const params = Promise.resolve({ locale: 'en' });
    const html = renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0]));
    expect(html).not.toContain('name="website"');
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ['en', 'https://izipply.example/en', 'en_US'],
  ['de', 'https://izipply.example/de', 'de_DE'],
])('gives /%s its own canonical, hreflang, Open Graph and Twitter metadata', async (locale, canonical, openGraphLocale) => {
  vi.stubEnv('SITE_URL', 'https://izipply.example');
  try {
    const page = await landingMetadata({ params: Promise.resolve({ locale }) } as Parameters<typeof landingMetadata>[0]);
    const layout = await siteMetadata();
    expect(String(layout.metadataBase)).toBe('https://izipply.example/');
    // The layout does not opt every path under `[locale]` into indexing; only the real page does.
    expect(layout.robots).toBeUndefined();
    expect(page.robots).toEqual({ index: true, follow: true });
    expect(page.title).toEqual({ absolute: COPY[locale as 'en' | 'de'].meta.title });
    expect(page.description).toBe(COPY[locale as 'en' | 'de'].meta.description);
    expect(page.alternates).toEqual({
      canonical,
      languages: {
        de: 'https://izipply.example/de',
        en: 'https://izipply.example/en',
        'x-default': 'https://izipply.example/en',
      },
    });
    expect(page.openGraph).toMatchObject({
      type: 'website',
      siteName: 'izipply',
      title: COPY[locale as 'en' | 'de'].meta.title,
      description: COPY[locale as 'en' | 'de'].meta.description,
      url: canonical,
      locale: openGraphLocale,
      alternateLocale: locale === 'en' ? 'de_DE' : 'en_US',
    });
    expect(page.twitter).toMatchObject({
      card: 'summary_large_image',
      title: COPY[locale as 'en' | 'de'].meta.title,
      description: COPY[locale as 'en' | 'de'].meta.description,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['en', 'de'] as const)('shares the current /%s headline and image across both public pages', async (locale) => {
  vi.stubEnv('SITE_URL', 'https://izipply.example');
  try {
    const { title, note } = LANDING[locale].hero;
    const image = {
      url: `https://izipply.example/${locale}/og?v=2`,
      width: 1200, height: 630, alt: `izipply. ${title.join(' ')} ${note}`,
    };
    const props = { params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) };
    for (const page of [await landingMetadata(props), await howMetadata(props)]) {
      expect(page.openGraph).toMatchObject({ images: [image] });
      expect(page.twitter).toMatchObject({ images: [image] });
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it('does not redirect the old demo paths in demo mode', () => {
  vi.stubEnv('JOBFILL_DEMO', '1');
  try {
    for (const path of ['/en/demo', '/de/demo']) {
      const response = proxy(new NextRequest(`https://demo.izipply.com${path}`));
      expect(response.status, path).toBe(200);
      expect(response.headers.get('x-middleware-next'), path).toBe('1');
      expect(response.headers.get('location'), path).toBeNull();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it('leaves out absolute URLs when SITE_URL is not set, rather than guessing a domain', async () => {
  vi.stubEnv('SITE_URL', '');
  try {
    const layout = await siteMetadata();
    const page = await landingMetadata({ params: Promise.resolve({ locale: 'de' }) } as Parameters<typeof landingMetadata>[0]);
    expect(layout.metadataBase).toBeUndefined();
    expect(page.alternates).toBeUndefined();
    expect(page.openGraph).toMatchObject({ type: 'website', siteName: 'izipply', url: undefined });
    expect(robots().sitemap).toBeUndefined();
    expect(sitemap()).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('points robots at the public pages and away from the app, and lists the sitemap only with SITE_URL', () => {
  const result = robots();
  const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
  expect(rule).toMatchObject({ userAgent: '*', allow: '/' });
  expect(rule.disallow).toEqual(expect.arrayContaining(['/api/', '/sign-in', '/board', '/jobs', '/settings', '/analytics']));

  vi.stubEnv('SITE_URL', 'https://izipply.example');
  try {
    expect(robots().sitemap).toBe('https://izipply.example/sitemap.xml');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('lists both locales and How it works with their language alternates in the sitemap', () => {
  vi.stubEnv('SITE_URL', 'https://izipply.example');
  try {
    const languages = { de: 'https://izipply.example/de', en: 'https://izipply.example/en', 'x-default': 'https://izipply.example/en' };
    const howLanguages = { de: 'https://izipply.example/de/how-it-works', en: 'https://izipply.example/en/how-it-works', 'x-default': 'https://izipply.example/en/how-it-works' };
    expect(sitemap()).toEqual([
      { url: 'https://izipply.example/en', changeFrequency: 'monthly', priority: 1, alternates: { languages } },
      { url: 'https://izipply.example/de', changeFrequency: 'monthly', priority: 1, alternates: { languages } },
      { url: 'https://izipply.example/en/how-it-works', changeFrequency: 'monthly', priority: 0.7, alternates: { languages: howLanguages } },
      { url: 'https://izipply.example/de/how-it-works', changeFrequency: 'monthly', priority: 0.7, alternates: { languages: howLanguages } },
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps the private app, sign-in and global 404 out of search indexes', () => {
  for (const metadata of [appMetadata, signInMetadata, notFoundMetadata]) {
    expect(metadata.robots).toEqual(PRIVATE_ROBOTS);
  }
  expect(PRIVATE_ROBOTS).toEqual({ index: false, follow: false });
});

it('gives only the private app the install manifest, Apple web app and cover viewport', async () => {
  expect(appMetadata.manifest).toBe('/manifest.webmanifest');
  expect(appMetadata.appleWebApp).toEqual({ capable: true, title: 'izipply', statusBarStyle: 'black-translucent' });
  expect(appViewport.viewportFit).toBe('cover');
  const site = await siteMetadata();
  expect(site.manifest).toBeUndefined();
  expect(site.appleWebApp).toBeUndefined();
});

it('does not serve other languages', async () => {
  await expect(SiteLayout({ params: Promise.resolve({ locale: 'fr' }), children: null } as Parameters<typeof SiteLayout>[0])).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
});

it.each(['en', 'de'] as const)('renders the three how-it-works diagrams as figures with their steps in order', (locale) => {
  const copy = COPY[locale].diagrams;
  const diagrams = [
    { id: 'fill', html: renderToStaticMarkup(FillDiagram({ locale })), steps: copy.fill.steps.map((step) => step.name), caption: copy.fill.caption },
    { id: 'replies', html: renderToStaticMarkup(RepliesDiagram({ locale })), steps: copy.replies.steps.map((step) => step.name), caption: copy.replies.caption },
    { id: 'data', html: renderToStaticMarkup(DataDiagram({ locale })), steps: copy.data.steps.map((step) => step.name), caption: copy.data.caption },
  ];
  for (const diagram of diagrams) {
    expect(diagram.html).toContain(`<figure class="lp-dgm lp-dgm--${diagram.id}" data-diagram="${diagram.id}" data-theme="dark" lang="${locale}">`);
    expect(diagram.html).toContain(`<figcaption class="lp-sr">${diagram.caption}</figcaption>`);
    expect(diagram.html).toMatch(/<svg class="lp-dgm-arrows"[^>]*aria-hidden="true"/);
    const list = /<ol class="lp-dgm-steps">([\s\S]*?)<\/ol>/.exec(diagram.html)?.[1];
    expect(list, `${locale} ${diagram.id} ordered list`).toBeDefined();
    const positions = diagram.steps.map((name) => list!.indexOf(`<p class="lp-dgm-name">${name}`));
    for (const position of positions) expect(position, `${locale} ${diagram.id}`).toBeGreaterThan(-1);
    expect(positions, `${locale} ${diagram.id} step order`).toEqual([...positions].sort((a, b) => a - b));
  }
});

it('renders the light diagram variant for the fixture theme switch', () => {
  const html = renderToStaticMarkup(FillDiagram({ locale: 'en', theme: 'light' }));
  expect(html).toContain('data-theme="light"');
});

it.each(['en', 'de'])('serves /%s/how-it-works with the three detailed diagrams and their explanations', async (locale) => {
  const params = Promise.resolve({ locale });
  const html = renderToStaticMarkup(
    await SiteLayout({ params, children: await HowItWorksPage({ params } as Parameters<typeof HowItWorksPage>[0]) } as Parameters<typeof SiteLayout>[0]),
  );
  const copy = COPY[locale as 'en' | 'de'];
  const other = locale === 'en' ? 'de' : 'en';
  expect(html).toContain(`lang="${locale}"`);
  expect(html).toContain(`<h1>${copy.howPage.heading}</h1>`);
  expect(html).toContain(copy.howPage.intro);
  expect(html).toContain(`href="/${locale}"`);
  expect(html).toContain(copy.howPage.back);
  // The nav and footer link to this page, including in the other language.
  expect(html).toContain(`href="/${locale}/how-it-works"`);
  expect(html).toContain(`href="/${other}/how-it-works"`);
  // The three detailed diagrams live here, not the one-row overview.
  for (const id of ['fill', 'replies', 'data']) {
    expect(html).toContain(`data-diagram="${id}"`);
  }
  expect(html).not.toContain('data-diagram="overview"');
  // Their explanations travel with them.
  expect(html).toContain(copy.forms.text);
  expect(html).toContain(copy.loop.text);
  expect(html).toContain(copy.privacy.text);
  expect(html).toContain(copy.privacy.table.caption);
  expect(html).toContain(copy.agents.text);
  for (const system of TESTED_SYSTEMS) expect(html).toContain(system);
});

it.each([
  ['en', 'https://izipply.example/en/how-it-works', 'en_US'],
  ['de', 'https://izipply.example/de/how-it-works', 'de_DE'],
])('gives /%s/how-it-works its own canonical, hreflang, Open Graph and Twitter metadata', async (locale, canonical, openGraphLocale) => {
  vi.stubEnv('SITE_URL', 'https://izipply.example');
  try {
    const page = await howMetadata({ params: Promise.resolve({ locale }) } as Parameters<typeof howMetadata>[0]);
    const copy = COPY[locale as 'en' | 'de'];
    expect(page.robots).toEqual({ index: true, follow: true });
    expect(page.title).toEqual({ absolute: copy.howPage.meta.title });
    expect(page.description).toBe(copy.howPage.meta.description);
    expect(page.alternates).toEqual({
      canonical,
      languages: {
        de: 'https://izipply.example/de/how-it-works',
        en: 'https://izipply.example/en/how-it-works',
        'x-default': 'https://izipply.example/en/how-it-works',
      },
    });
    expect(page.openGraph).toMatchObject({
      type: 'website',
      siteName: 'izipply',
      title: copy.howPage.meta.title,
      description: copy.howPage.meta.description,
      url: canonical,
      locale: openGraphLocale,
      alternateLocale: locale === 'en' ? 'de_DE' : 'en_US',
    });
    expect(page.twitter).toMatchObject({ card: 'summary_large_image', title: copy.howPage.meta.title });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['en', 'de'] as const)('leaves the detailed diagrams on How it works and links there from the home page', async (locale) => {
  const params = Promise.resolve({ locale });
  const landing = renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0]));
  for (const id of ['overview', 'fill', 'replies', 'data']) expect(landing).not.toContain(`data-diagram="${id}"`);
  expect(landing).toContain(`href="/${locale}/how-it-works"`);
});

const ENTITIES: Record<string, string> = { '&amp;': '&', '&nbsp;': ' ', '&#x27;': "'", '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>' };

/**
 * Visible words in markup React rendered: one pass that skips tags and script or style blocks in any case, then
 * decodes entities in a single replace, so a decoded '&' is never decoded again.
 */
function wordCount(html: string): number {
  const lower = html.toLowerCase();
  let text = '';
  for (let i = 0; i < html.length;) {
    const block = ['script', 'style'].find((tag) => lower.startsWith(`<${tag}`, i));
    if (block) {
      const end = lower.indexOf(`</${block}`, i);
      i = end < 0 ? html.length : lower.indexOf('>', end) + 1 || html.length;
    } else if (html[i] === '<') {
      i = html.indexOf('>', i) + 1 || html.length;
    } else {
      text += html[i++];
      continue;
    }
    text += ' ';
  }
  return text.replace(/&(?:amp|nbsp|#x27|#39|quot|lt|gt);/g, (entity) => ENTITIES[entity] ?? entity)
    .split(/\s+/).filter(Boolean).length;
}

it('counts words the way a reader sees them', () => {
  expect(wordCount('<p>One &amp;amp; two</p><SCRIPT type="x">not counted</SCRIPT><style>a{}</style> three')).toBe(4);
});

it.each([
  ['en', 1876],
  ['de', 1802],
])('keeps the /%s home page body copy to at most half of what it was before the redesigns', async (locale, before) => {
  const params = Promise.resolve({ locale });
  const html = renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0]));
  const main = /<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? '';
  const after = wordCount(main);
  expect(after * 2).toBeLessThanOrEqual(before);
  // Every section keeps its picture: the dashboard, the side panel, the story, the data flow and agent suggestions.
  for (const picture of ['class="ln-preview"', 'class="ln-inbox"', 'class="ln-side"', 'class="ln-sheet"', 'class="ln-flow"', 'class="ln-agents"']) {
    expect(main).toContain(picture);
  }
});

it.each(['en', 'de'])('keeps width and height on every image on the public pages', async (locale) => {
  const params = Promise.resolve({ locale });
  const pages = [
    renderToStaticMarkup(await Landing({ params } as Parameters<typeof Landing>[0])),
    renderToStaticMarkup(await HowItWorksPage({ params } as Parameters<typeof HowItWorksPage>[0])),
  ];
  for (const html of pages) {
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
      expect(tag).toMatch(/\bwidth="\d+"/);
      expect(tag).toMatch(/\bheight="\d+"/);
    }
  }
});

it('calls the app landing screen Home, not Today, in both languages', () => {
  expect(COPY.en.board.points[0]?.name).toBe('Home.');
  expect(COPY.de.board.points[0]?.name).toBe('Start.');
  expect(COPY.en.agents.text).toContain('waits on Home');
  expect(COPY.en.agents.text).not.toContain('Today');
  expect(COPY.de.agents.text).toContain('„Start“');
  expect(COPY.de.agents.text).not.toContain('Heute');
});
