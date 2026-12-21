import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COPY, TESTED_SYSTEMS } from '@/app/(site)/[locale]/copy';
import SiteLayout from '@/app/(site)/[locale]/layout';
import { sanitizePageView } from '@/app/website-analytics';
import LegalRoute, { generateMetadata as legalMetadata } from '@/app/(site)/[locale]/[legal]/page';
import { missingFields, OPERATOR, type Operator } from '@/lib/legal';

// The legal pages read the operator from web/lib/legal.ts. Tests swap in a complete one where
// they need it; everything else sees the file exactly as committed.
const operator = vi.hoisted(() => ({ current: undefined as Operator | undefined }));
vi.mock('@/lib/legal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/legal')>();
  return {
    ...actual,
    get OPERATOR() {
      return operator.current ?? actual.OPERATOR;
    },
    missingFields: (page: Parameters<typeof actual.missingFields>[0], value?: Operator) =>
      actual.missingFields(page, value ?? operator.current ?? actual.OPERATOR),
  };
});
afterEach(() => {
  operator.current = undefined;
  vi.unstubAllEnvs();
});

const EMPTY: Operator = {
  name: '', register: '', street: '', postalCode: '', city: '', country: '', email: '',
  phone: '', vatId: '', contentResponsible: '', hostingProvider: '', errorReporting: '',
};
const COMPLETE: Operator = {
  ...EMPTY,
  name: 'Erika Musterfrau',
  street: 'Musterweg 1',
  postalCode: '20095',
  city: 'Hamburg',
  country: 'Deutschland',
  email: 'kontakt@example.org',
  contentResponsible: 'Erika Musterfrau, Anschrift wie oben',
  hostingProvider: 'Beispiel Hosting GmbH, Berlin',
};

const PAGES = [
  ['en', 'imprint', 'imprint'],
  ['en', 'privacy', 'privacy'],
  ['de', 'impressum', 'imprint'],
  ['de', 'datenschutz', 'privacy'],
] as const;

async function render(locale: string, legal: string) {
  const params = Promise.resolve({ locale, legal });
  const page = await LegalRoute({ params } as Parameters<typeof LegalRoute>[0]);
  return renderToStaticMarkup(
    await SiteLayout({ params: Promise.resolve({ locale }), children: page } as Parameters<typeof SiteLayout>[0]),
  );
}
const metadata = (locale: string, legal: string) =>
  legalMetadata({ params: Promise.resolve({ locale, legal }) } as Parameters<typeof legalMetadata>[0]);

describe('missingFields', () => {
  it('lists every required field of an empty operator, and none of the optional ones', () => {
    expect(missingFields('imprint', EMPTY)).toEqual(['name', 'street', 'postalCode', 'city', 'country', 'email', 'contentResponsible']);
    expect(missingFields('privacy', EMPTY)).toEqual(['name', 'street', 'postalCode', 'city', 'country', 'email', 'hostingProvider']);
  });

  it('treats whitespace as empty and a complete operator as complete', () => {
    expect(missingFields('imprint', { ...COMPLETE, email: '   ' })).toEqual(['email']);
    expect(missingFields('imprint', COMPLETE)).toEqual([]);
    expect(missingFields('privacy', COMPLETE)).toEqual([]);
  });
});

describe('the legal pages', () => {
  it.each(PAGES)('/%s/%s says what is missing and stays out of search indexes while the operator is incomplete', async (locale, legal, page) => {
    operator.current = { ...EMPTY, name: 'Erika Musterfrau' };
    const html = await render(locale, legal);
    expect(html).toContain(`lang="${locale}"`);
    expect((html.match(/<h1[\s>]/g) ?? []).length).toBe(1);
    expect(html).toContain(locale === 'de' ? 'Angaben folgen' : 'Details to follow');
    // The notice names the fields the owner still has to fill in web/lib/legal.ts.
    const missing = /data-missing="([^"]*)"/.exec(html)?.[1];
    expect(missing?.split(' ')).toEqual(missingFields(page, operator.current));
    expect(missing).not.toContain('name');
    expect((await metadata(locale, legal)).robots).toEqual({ index: false, follow: true });
    // Every public page links to both legal pages.
    expect(html).toContain(locale === 'en' ? 'href="/en/imprint"' : 'href="/de/impressum"');
    expect(html).toContain(locale === 'en' ? 'href="/en/privacy"' : 'href="/de/datenschutz"');
  });

  it.each(PAGES)('/%s/%s shows the operator and is indexable once the details are complete', async (locale, legal) => {
    operator.current = COMPLETE;
    const html = await render(locale, legal);
    expect(html).not.toContain('data-missing');
    expect(html).toContain('Erika Musterfrau');
    expect(html).toContain('20095 Hamburg');
    expect(html).toContain('mailto:kontakt@example.org');
    expect((await metadata(locale, legal)).robots).toEqual({ index: true, follow: true });
  });

  it('names the content responsible in the imprint and the host in the privacy notice', async () => {
    operator.current = COMPLETE;
    expect(await render('de', 'impressum')).toContain('Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV');
    expect(await render('de', 'impressum')).toContain('Erika Musterfrau, Anschrift wie oben');
    expect(await render('en', 'privacy')).toContain('hosted by Beispiel Hosting GmbH, Berlin');
    expect(await render('de', 'datenschutz')).toContain('bei Beispiel Hosting GmbH, Berlin');
  });

  it('says error reports leave the server only when an error-tracking service is configured', async () => {
    operator.current = COMPLETE;
    expect(await render('en', 'privacy')).toContain('not sent to any outside service');
    operator.current = { ...COMPLETE, errorReporting: 'Sentry (Functional Software, Inc.)' };
    const html = await render('en', 'privacy');
    expect(html).toContain('also sent to Sentry (Functional Software, Inc.)');
    expect(html).not.toContain('not sent to any outside service');
  });

  it.each([['en', 'privacy'], ['de', 'datenschutz']])(
    '/%s/%s discloses Cloudflare only when analytics is enabled',
    async (locale, legal) => {
      vi.stubEnv('CLOUDFLARE_WEB_ANALYTICS_TOKEN', '');
      expect(await render(locale, legal)).not.toContain('Cloudflare Web Analytics');
      vi.stubEnv('CLOUDFLARE_WEB_ANALYTICS_TOKEN', 'a1'.repeat(16));
      const html = await render(locale, legal);
      expect(html).toContain('Cloudflare Web Analytics');
      expect(html).toContain('https://www.cloudflare.com/privacypolicy/');
      expect(html).not.toContain('data-cf-beacon=');
    },
  );

  it.each([
    ['en', 'privacy', 'SITE_LANDING_ONLY'],
    ['de', 'datenschutz', 'JOBFILL_DEMO'],
  ])('/%s/%s discloses Vercel analytics for the corresponding hosted production site', async (locale, legal, mode) => {
    vi.stubEnv(mode, '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(await render(locale, legal)).not.toContain('https://vercel.com/docs/analytics/privacy-policy');

    vi.stubEnv('VERCEL_ENV', 'production');
    const html = await render(locale, legal);
    expect(html).toContain('https://vercel.com/docs/analytics/privacy-policy');
    expect(html).not.toContain('We use no analytics tools');
    expect(html).not.toContain('Wir verwenden keine Analysewerkzeuge');
    if (mode === 'JOBFILL_DEMO') expect(html).toContain('bis zu sieben Tagen');
  });

  it('matches the committed operator: noindex exactly while a required field is empty', async () => {
    for (const [locale, legal, page] of PAGES) {
      const complete = missingFields(page, OPERATOR).length === 0;
      expect((await metadata(locale, legal)).robots).toEqual({ index: complete, follow: true });
    }
  });

  it.each([
    ['en', 'impressum'],
    ['de', 'imprint'],
    ['de', 'privacy'],
    ['en', 'nothing'],
  ])('answers /%s/%s with a 404', async (locale, legal) => {
    await expect(render(locale, legal)).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
    expect(await metadata(locale, legal)).toEqual({});
  });
});

describe('website analytics data sent to Vercel', () => {
  it.each([
    ['landing', 'https://izipply.com/en?email=private@example.com#secret', 'https://izipply.com/en'],
    ['demo', 'https://demo.izipply.com/?token=secret#job', 'https://demo.izipply.com/'],
  ] as const)('strips query parameters and fragments from %s page views', (site, url, expected) => {
    expect(sanitizePageView({ type: 'pageview', url }, site)).toEqual({ type: 'pageview', url: expected });
  });

  it.each([
    ['demo', 'pageview', 'https://demo.izipply.com/jobs/123'],
    ['demo', 'pageview', 'https://izipply-demo-preview.vercel.app/'],
    ['landing', 'event', 'https://izipply.com/en'],
  ] as const)('discards %s %s at %s', (site, type, url) => {
    expect(sanitizePageView({ type, url }, site)).toBeNull();
  });
});

describe('the systems the landing page names', () => {
  it('are each filled by a committed form fixture in the extension tests', () => {
    const fixtures = readdirSync('../tests/fixtures');
    const tests = ['../tests/fill.test.ts', '../tests/german.test.ts'].map((file) => readFileSync(file, 'utf8')).join('\n');
    for (const name of TESTED_SYSTEMS) {
      const fixture = fixtures.find((file) => file.toLowerCase().startsWith(name.toLowerCase()) && file.endsWith('.html'));
      expect(fixture, name).toBeDefined();
      expect(tests, name).toContain(`load('${fixture}'`);
    }
  });
});

describe('what the landing page says reaches a model', () => {
  it('is what PRIVACY.md promises: only mail naming a company on the list, in both languages', () => {
    expect(readFileSync('../PRIVACY.md', 'utf8').replace(/\s+/g, ' ')).toContain('emails that name a company on your list are sent to that model');
    const scope = { en: 'name a company on your list', de: 'eine Firma von deiner Liste nennen' } as const;
    for (const locale of ['en', 'de'] as const) {
      const copy = COPY[locale];
      const claims = [copy.loop.points[1]?.text, copy.diagrams.data.side.model.text];
      for (const claim of claims) expect(claim, locale).toContain(scope[locale]);
    }
  });
});
