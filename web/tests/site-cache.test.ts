import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import nextConfig from '../next.config';
import { config as proxyConfig, proxy } from '@/proxy';
import * as siteLayout from '@/app/(site)/[locale]/layout';
import { generateStaticParams as legalParams } from '@/app/(site)/[locale]/[legal]/page';

const siteFolder = resolve(__dirname, '../app/(site)/[locale]');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the proxy matcher skips static files', () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig: {}, url });

  it.each([
    '/_next/static/chunks/app.js',
    '/_next/image?url=%2Fsite%2Fhero-backdrop.webp&w=640&q=75',
    '/site/hero-backdrop.webp',
    '/site/tile-inbox.webp',
    '/icons/icon-192.png',
    '/robots.txt',
    '/sitemap.xml',
    '/icon.png',
    '/icon.svg',
    '/apple-icon.png',
  ])('does not run on %s', (url) => {
    expect(matches(url)).toBe(false);
  });

  it.each([
    '/',
    '/en',
    '/de',
    '/en/how-it-works',
    '/de/datenschutz',
    '/en/og',
    '/manifest.webmanifest',
    '/api/sync',
    '/settings',
    '/en/demo',
  ])('still runs on %s', (url) => {
    expect(matches(url)).toBe(true);
  });

  it('never sets the demo visitor cookie on a static asset, but still sets it on a page', () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    for (const path of [
      '/_next/static/chunks/app.js',
      '/site/hero-backdrop.webp',
      '/icons/icon-192.png',
      '/robots.txt',
      '/sitemap.xml',
      '/icon.png',
      '/apple-icon.png',
    ]) {
      const asset = proxy(new NextRequest(`https://demo.izipply.com${path}`));
      expect(asset.headers.get('set-cookie'), path).toBeNull();
      expect(asset.cookies.getAll(), path).toEqual([]);
      expect(asset.headers.get('x-middleware-next'), path).toBe('1');
    }
    const page = proxy(new NextRequest('https://demo.izipply.com/'));
    expect(page.cookies.getAll().map((cookie) => cookie.name)).toEqual(['jobfill_demo_visitor']);
  });

  it('keeps the app manifest hidden in landing-only mode', () => {
    vi.stubEnv('SITE_LANDING_ONLY', '1');
    const request = new NextRequest('https://izipply.com/manifest.webmanifest');
    expect(proxy(request).status).toBe(404);
    expect(matches('/manifest.webmanifest')).toBe(true);
  });
});

describe('the public site cache headers', () => {
  const rules = async () => (await nextConfig.headers?.()) ?? [];
  const cacheControl = (source: string) =>
    rules().then((all) => all.find((rule) => rule.source === source)?.headers.find((header) => header.key === 'Cache-Control')?.value);

  it('caches /site and /icons assets for a year as immutable', async () => {
    for (const source of ['/site/:path*', '/icons/:path*']) {
      const value = await cacheControl(source);
      expect(value, source).toBe('public, max-age=31536000, immutable');
    }
  });

  it('caches the social image with an explicit long-lived header and loads its files once', async () => {
    const ogDir = resolve(process.cwd(), 'public/site/og');
    const reads: string[] = [];
    vi.doMock('node:fs/promises', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:fs/promises')>();
      return {
        ...actual,
        readFile: ((path: Parameters<typeof actual.readFile>[0], ...rest: unknown[]) => {
          if (String(path).startsWith(ogDir)) reads.push(String(path));
          return (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest);
        }) as typeof actual.readFile,
      };
    });
    vi.resetModules();
    const { GET } = await import('@/app/(site)/[locale]/og/route');
    const context = { params: Promise.resolve({ locale: 'en' }) } as Parameters<typeof GET>[1];
    const first = await GET(new Request('https://izipply.com/en/og'), context);
    expect(first.headers.get('content-type')).toBe('image/png');
    expect(first.headers.get('cache-control')).toBe('public, max-age=86400, s-maxage=31536000, stale-while-revalidate=604800');
    expect(reads).toHaveLength(4);
    const second = await GET(new Request('https://izipply.com/en/og'), context);
    expect(second.headers.get('cache-control')).toBe(first.headers.get('cache-control'));
    expect(reads, 'the second render reuses the cached font and image files').toHaveLength(4);
  }, 30_000);
});

describe('the public site renders statically when SITE_URL is known', () => {
  it('has no forced dynamic rendering and revalidates hourly', () => {
    expect('dynamic' in siteLayout).toBe(false);
    expect(siteLayout.revalidate).toBe(3600);
  });

  it('prerenders both locales only when the build has SITE_URL', () => {
    vi.stubEnv('SITE_URL', '');
    expect(siteLayout.generateStaticParams()).toEqual([]);
    expect(legalParams({ params: { locale: 'en' } })).toEqual([]);

    vi.stubEnv('SITE_URL', 'https://izipply.example');
    expect(siteLayout.generateStaticParams()).toEqual([{ locale: 'en' }, { locale: 'de' }]);
    expect(legalParams({ params: { locale: 'en' } })).toEqual([{ legal: 'imprint' }, { legal: 'privacy' }]);
    expect(legalParams({ params: { locale: 'de' } })).toEqual([{ legal: 'impressum' }, { legal: 'datenschutz' }]);
  });
});

describe('only the active locale copy reaches client components', () => {
  const clientFiles = readdirSync(siteFolder)
    .filter((name) => name.endsWith('.tsx'))
    .filter((name) => readFileSync(join(siteFolder, name), 'utf8').trimStart().startsWith("'use client'"));

  it('has the expected client components', () => {
    expect(clientFiles.sort()).toEqual(['hero-home-client.tsx', 'reply-loop-client.tsx', 'waitlist-form.tsx']);
  });

  it.each(readdirSync(siteFolder).filter((name) => name.endsWith('.tsx')))(
    '%s does not import a multi-locale dictionary at runtime when it is a client component',
    (name) => {
      const source = readFileSync(join(siteFolder, name), 'utf8');
      if (!source.trimStart().startsWith("'use client'")) return;
      expect(source).not.toMatch(/^\s*import\s+(?!type\b)[^;]*from\s+['"]\.\/(?:copy|picture-data|hero-fixtures)['"]/m);
      expect(source).not.toMatch(/\b(?:COPY|PICTURE_DATA|HERO_FIXTURES)\b/);
    },
  );

  it('slices the dictionaries in the server wrappers and the page', () => {
    const page = readFileSync(join(siteFolder, 'page.tsx'), 'utf8');
    const replyLoop = readFileSync(join(siteFolder, 'reply-loop.tsx'), 'utf8');
    const hero = readFileSync(join(siteFolder, 'hero-home.tsx'), 'utf8');
    expect(page).toContain('copy={copy.form}');
    expect(replyLoop).toContain('COPY[locale]');
    expect(replyLoop).toMatch(/copy=\{loop\}/);
    expect(hero).toContain('HERO_FIXTURES[locale]');
    expect(hero).not.toMatch(/^['"]use client['"]/m);
  });
});
