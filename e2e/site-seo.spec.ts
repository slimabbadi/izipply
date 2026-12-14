import { expect, test } from '@playwright/test';

const server = process.env.E2E_SERVER!;

/** The public waitlist pages, as an anonymous crawler or visitor meets them. */
test('the public site is localized and indexable in both languages', async ({ page, request }) => {
  for (const locale of ['en', 'de'] as const) {
    const response = await page.goto(`${server}/${locale}`);
    expect(response?.status()).toBe(200);

    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page).toHaveTitle(/izipply/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${server}/${locale}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /izipply/);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute('content', 'izipply');
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${server}/${locale}`);

    // Next names the generated image route with a hash, so follow the tag rather than guessing the path.
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(ogImage).toMatch(/^https?:\/\//);
    const imagePath = new URL(ogImage!);
    const image = await request.get(`${server}${imagePath.pathname}${imagePath.search}`);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toContain('image/png');
    await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute('href', `${server}/de`);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', `${server}/en`);

    // One heading, and structured data that parses: no invented ratings, prices or reviews.
    expect(await page.locator('h1').count()).toBe(1);
    const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
    expect(jsonLd).toBeTruthy();
    const data = JSON.parse(jsonLd!);
    expect(data).toMatchObject({ '@type': 'SoftwareApplication', name: 'izipply', inLanguage: locale, isAccessibleForFree: true });
    expect(data).not.toHaveProperty('aggregateRating');
    expect(data).not.toHaveProperty('offers');

    // The other language is one link away.
    await expect(page.locator(`a[href="/${locale === 'en' ? 'de' : 'en'}"]`).first()).toBeVisible();
  }

  const robots = await request.get(`${server}/robots.txt`);
  expect(robots.status()).toBe(200);
  const rules = await robots.text();
  expect(rules).toContain('Disallow: /api/');
  expect(rules).toContain(`Sitemap: ${server}/sitemap.xml`);

  const sitemap = await request.get(`${server}/sitemap.xml`);
  expect(sitemap.status()).toBe(200);
  const urls = await sitemap.text();
  expect(urls).toContain(`${server}/en`);
  expect(urls).toContain(`${server}/de`);
  expect(urls).toContain('hreflang="de"');
});

test('omits absolute URLs instead of guessing when SITE_URL is unset', async ({ page, request }) => {
  const noSiteUrl = process.env.E2E_SERVER_NO_SITE_URL!;

  for (const locale of ['en', 'de'] as const) {
    const response = await page.goto(`${noSiteUrl}/${locale}`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);

    const html = await page.content();
    expect(html).not.toContain('localhost');
    expect(html).not.toContain('og:image');
    expect(html).not.toContain('twitter:image');
    expect(html).not.toContain('og:url');
    expect(await page.locator('link[rel="canonical"]').count()).toBe(0);
  }

  const robots = await request.get(`${noSiteUrl}/robots.txt`);
  expect(robots.status()).toBe(200);
  expect(await robots.text()).not.toContain('Sitemap:');

  const sitemap = await request.get(`${noSiteUrl}/sitemap.xml`);
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).not.toContain('<loc>');
});

test('the private app and the global 404 stay noindex, nofollow', async ({ page }) => {
  for (const [path, status] of [['/settings', 200], ['/this/does/not/exist', 404]] as const) {
    const response = await page.goto(`${server}${path}`);
    expect(response?.status(), path).toBe(status);
    const html = await page.content();
    expect(html, path).toContain('name="robots" content="noindex, nofollow"');
    expect(html, path).not.toContain('content="index, follow"');
  }
});

test('the social image, icon and crawler files are reachable without signing in', async ({ request }) => {
  for (const path of ['/icon.png', '/apple-icon.png', '/robots.txt', '/sitemap.xml']) {
    const response = await request.get(`${server}${path}`);
    expect(response.status(), path).toBe(200);
  }
});
