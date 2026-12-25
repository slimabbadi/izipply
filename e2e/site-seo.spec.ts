import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, test } from './test';
import { freePort } from './ports';

const root = new URL('..', import.meta.url).pathname;
const webRoot = `${root}web/`;
const webBin = (name: string) => `${webRoot}node_modules/.bin/${name}`;
const server = () => process.env.E2E_SERVER!;

/** Spawns a throwaway Next production server with SITE_URL unset for the single test that needs it. */
async function startNoSiteUrlServer() {
  const logs = `${root}e2e/output/logs`;
  mkdirSync(logs, { recursive: true });

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    DATABASE_URL: process.env.E2E_DATABASE_URL!,
    OWNER_EMAIL: 'owner@example.com',
    GOOGLE_CLIENT_ID: 'e2e-client-id',
    GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
    BETTER_AUTH_URL: url,
    SITE_URL: '',
    DEV_SKIP_SIGN_IN: '1',
    NODE_ENV: 'production',
  };

  const child = spawn(webBin('next'), ['start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: webRoot, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = createWriteStream(`${logs}/web-nosite.log`);
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  let exited = false;
  child.once('exit', () => { exited = true; });

  const stop = async () => {
    if (child.pid && child.exitCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
      await Promise.race([new Promise((done) => child.once('exit', done)), sleep(5000)]);
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    log.end();
  };

  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (exited) throw new Error(`The web app without SITE_URL exited early:\n${readFileSync(`${logs}/web-nosite.log`, 'utf8').slice(-1500)}`);
      if (await fetch(`${url}/api/health`).then((res) => res.status === 204, () => false)) break;
      if (Date.now() > deadline) throw new Error('Timed out waiting for the web app without SITE_URL.');
      await sleep(50);
    }
  } catch (error) {
    await stop();
    throw error;
  }

  return { url, stop };
}

/** The public waitlist pages, as an anonymous crawler or visitor meets them. */
test('the public site is localized and indexable in both languages', async ({ page, request }) => {
  for (const locale of ['en', 'de'] as const) {
    const response = await page.goto(`${server()}/${locale}`);
    expect(response?.status()).toBe(200);

    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page).toHaveTitle(/izipply/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${server()}/${locale}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /izipply/);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute('content', 'izipply');
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${server()}/${locale}`);

    // Follow the versioned URL a social crawler sees.
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(ogImage).toMatch(/^https?:\/\//);
    const imagePath = new URL(ogImage!);
    const image = await request.get(`${server()}${imagePath.pathname}${imagePath.search}`);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toContain('image/png');
    await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute('href', `${server()}/de`);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', `${server()}/en`);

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

  const robots = await request.get(`${server()}/robots.txt`);
  expect(robots.status()).toBe(200);
  const rules = await robots.text();
  expect(rules).toContain('Disallow: /api/');
  expect(rules).toContain(`Sitemap: ${server()}/sitemap.xml`);

  const sitemap = await request.get(`${server()}/sitemap.xml`);
  expect(sitemap.status()).toBe(200);
  const urls = await sitemap.text();
  expect(urls).toContain(`${server()}/en`);
  expect(urls).toContain(`${server()}/de`);
  expect(urls).not.toContain(`${server()}/en/demo`);
  expect(urls).not.toContain(`${server()}/de/demo`);
  expect(urls).toContain(`${server()}/en/how-it-works`);
  expect(urls).toContain(`${server()}/de/how-it-works`);
  expect(urls).toContain('hreflang="de"');
});

test('the old demo pages redirect permanently to the real demo', async ({ request }) => {
  for (const path of ['/en/demo', '/de/demo']) {
    const response = await request.get(`${server()}${path}`, { maxRedirects: 0 });
    expect(response.status(), path).toBe(308);
    expect(response.headers()['location'], path).toBe('https://demo.izipply.com/');
  }
});

test('omits absolute URLs instead of guessing when SITE_URL is unset', async ({ page, request }) => {
  test.setTimeout(180_000);
  const { url: noSiteUrl, stop } = await startNoSiteUrlServer();

  try {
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
  } finally {
    await stop();
  }
});

test('the private app and the global 404 stay noindex, nofollow', async ({ page }) => {
  for (const [path, status] of [['/settings', 200], ['/this/does/not/exist', 404]] as const) {
    const response = await page.goto(`${server()}${path}`);
    expect(response?.status(), path).toBe(status);
    const html = await page.content();
    expect(html, path).toContain('name="robots" content="noindex, nofollow"');
    expect(html, path).not.toContain('content="index, follow"');
  }
});

test('the social image, icon and crawler files are reachable without signing in', async ({ request }) => {
  const png = async (path: string) => {
    const response = await request.get(`${server()}${path}`);
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toContain('image/png');
    const body = await response.body();
    expect(body.subarray(1, 4).toString(), path).toBe('PNG');
    return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
  };
  expect(await png('/icon.png')).toEqual({ width: 32, height: 32 });
  expect(await png('/apple-icon.png')).toEqual({ width: 180, height: 180 });

  const iconSvg = await request.get(`${server()}/icon.svg`);
  expect(iconSvg.status()).toBe(200);
  expect(iconSvg.headers()['content-type']).toContain('image/svg+xml');
  expect(await iconSvg.text()).toContain('M19 8H30A26 26 0 0 0 56 34V45');

  for (const path of ['/robots.txt', '/sitemap.xml']) {
    const response = await request.get(`${server()}${path}`);
    expect(response.status(), path).toBe(200);
  }
});

const LEGAL = { en: ['/en/imprint', '/en/privacy'], de: ['/de/impressum', '/de/datenschutz'] } as const;

test('the landing page shows every section and reaches the repository and both legal pages', async ({ page, request }) => {
  for (const locale of ['en', 'de'] as const) {
    await page.goto(`${server()}/${locale}`);
    for (const id of ['try', 'discover', 'story', 'privacy', 'hosting', 'install']) {
      await expect(page.locator(`section#${id} h2#${id}-title`), `${locale} #${id}`).toBeVisible();
    }
    // The brand is the Nest lockup in the header and the footer.
    for (const brand of ['.lp-header .lp-brand', '.lp-footer .lp-brand']) {
      await expect(page.locator(`${brand} svg.lp-lockup`)).toBeVisible();
      await expect(page.locator(`${brand} .brand-lockup-mark`)).toHaveCount(1);
    }
    // The main action, in the header, the hero and the install section.
    await expect(page.locator('a.btn[href="https://github.com/slimabbadi/izipply"]')).toHaveCount(3);
    // The demo opens in a new tab from the hero, its picture and the dashboard section.
    for (const demo of ['.ln-actions a', 'a.ln-preview-link', '#try .ln-section-head a']) {
      await expect(page.locator(`${demo}[href="https://demo.izipply.com"][target="_blank"]`), demo).toHaveCount(1);
    }
    // The header's section links land on this page's sections.
    for (const id of ['try', 'privacy', 'hosting', 'install']) await expect(page.locator(`.lp-header a[href="#${id}"]`)).toBeVisible();
    // How it works is linked from the header and footer.
    await expect(page.locator(`.lp-header a[href="/${locale}/how-it-works"]`)).toBeVisible();
    await expect(page.locator(`.lp-footer a[href="/${locale}/how-it-works"]`)).toBeVisible();

    const footer = page.locator('footer');
    for (const path of LEGAL[locale]) {
      await expect(footer.locator(`a[href="${path}"]`)).toBeVisible();
      const response = await request.get(`${server()}${path}`);
      expect(response.status(), path).toBe(200);
    }
  }
});

test('the legal pages render in both languages and stay noindex while the operator details are missing', async ({ page }) => {
  for (const locale of ['en', 'de'] as const) {
    for (const path of LEGAL[locale]) {
      await page.goto(`${server()}${path}`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      expect(await page.locator('h1').count()).toBe(1);
      // web/lib/legal.ts ships empty, so every page says so and asks not to be indexed.
      await expect(page.locator('.lp-legal-pending')).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(page.locator('footer a[href="' + LEGAL[locale][0] + '"]')).toBeVisible();
      await expect(page.locator('footer a[href="' + LEGAL[locale][1] + '"]')).toBeVisible();
    }
  }
});

test('the public pages set no cookies and load nothing from another server', async ({ page, context }) => {
  const origin = new URL(server()).origin;
  const elsewhere: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('data:') && new URL(url).origin !== origin) elsewhere.push(url);
  });
  // The test drives the page's timers, so a request put off until later is made now instead of waited for.
  // The clock also fakes animation frames; the scroll below needs real ones to load lazy content.
  await page.addInitScript(() => { Object.assign(window, { realFrame: window.requestAnimationFrame.bind(window) }); });
  await page.clock.install();
  for (const path of ['/en', '/de', '/en/how-it-works', '/de/how-it-works', ...LEGAL.en, ...LEGAL.de]) {
    await page.goto(`${server()}${path}`);
    // Scroll through, so anything loaded lazily is loaded too.
    await page.evaluate(async () => {
      const { realFrame } = window as unknown as { realFrame: typeof requestAnimationFrame };
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((resolve) => realFrame(resolve));
      }
    });
    await page.clock.runFor(60_000);
    // Requests are reported in the order they start, so once this one is answered the earlier ones are listed.
    await page.evaluate(() => fetch('/api/health'));
  }
  expect(elsewhere).toEqual([]);
  expect(await context.cookies()).toEqual([]);
});

test('the how-it-works page shows the three detailed diagrams in both languages', async ({ page }) => {
  for (const locale of ['en', 'de'] as const) {
    const response = await page.goto(`${server()}/${locale}/how-it-works`);
    expect(response?.status(), locale).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    expect(await page.locator('h1').count()).toBe(1);
    for (const id of ['fill', 'replies', 'data']) {
      await expect(page.locator(`[data-diagram="${id}"]`), `${locale} ${id}`).toBeVisible();
    }
    await expect(page.locator(`.lp-header a[href="/${locale}/how-it-works"]`)).toBeVisible();
    await expect(page.locator(`.lp-footer a[href="/${locale}/how-it-works"]`)).toBeVisible();
  }
});

test('the dashboard tour turns while it is in view and stops once the visitor picks a view', async ({ page }) => {
  await page.clock.install();
  await page.goto(`${server()}/en`);
  const tabs = page.getByRole('group', { name: 'Dashboard views' });
  await page.locator('#try .ln-views').scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await expect(tabs.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true');
  await page.clock.runFor(7_100);
  await expect(tabs.getByRole('button', { name: 'Replies' })).toHaveAttribute('aria-pressed', 'true');
  await tabs.getByRole('button', { name: 'Calendar' }).click();
  await page.mouse.move(0, 0);
  await page.clock.runFor(21_000);
  await expect(tabs.getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-pressed', 'true');
  await expect(tabs.getByRole('button', { name: /Play tour/ })).toBeVisible();
});

test('the landing page invites the first story step, and nothing moves under reduced motion', async ({ page, browser }) => {
  await page.goto(`${server()}/en`);
  await page.locator('.ln-step').scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await expect.poll(() => page.locator('.ln-step').evaluate((element) =>
    element.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length)).toBeGreaterThan(0);

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const reduced = await context.newPage();
  try {
    await reduced.goto(`${server()}/de`);
    // The tour waits for the visitor instead of turning on its own.
    await expect(reduced.getByRole('button', { name: /Tour starten/ })).toBeVisible();
    await reduced.locator('.ln-step button').click();
    // Every animation on the public pages is stopped: the CSS turns them off under reduced motion.
    for (const path of ['/de', '/de/how-it-works']) {
      if (path !== '/de') await reduced.goto(`${server()}${path}`);
      expect(await reduced.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').length), path).toBe(0);
    }
  } finally {
    await context.close();
  }
});

test('the landing hero shows the dashboard picture on a desktop and the dashboard section starts in the first view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const locale of ['en', 'de'] as const) {
    await page.goto(`${server()}/${locale}`);
    await expect(page.locator('.ln-hero h1')).toBeVisible();
    await expect(page.locator('.ln-hero .ln-hero-lede')).toBeVisible();
    await expect(page.locator('.ln-hero .ln-actions')).toBeVisible();
    await expect(page.locator('.ln-hero .ln-preview')).toBeVisible();
    const title = await page.locator('#try-title').boundingBox();
    expect(title, `${locale} dashboard title`).not.toBeNull();
    expect(title!.y, `${locale} dashboard title top`).toBeLessThan(800);
  }
});

test('the public pages fit a 390px phone without sideways scrolling', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    for (const path of ['/en', '/de', '/en/how-it-works', '/de/how-it-works', ...LEGAL.de]) {
      await page.goto(`${server()}${path}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBe(0);
    }
    // Phones skip the tilted hero picture and get the dashboard tour's sample replies instead.
    await page.goto(`${server()}/en`);
    await expect(page.locator('.ln-preview')).toBeHidden();
    await expect(page.locator('#try .ln-reply').first()).toBeVisible();
  } finally {
    await context.close();
  }
});

test('the demo and sample application fit a narrow phone before and after filling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  for (const locale of ['de', 'en']) {
    await page.goto(`${server()}/${locale}`);
    await page.evaluate(() => document.fonts.ready);
    const demo = page.locator('.ln-actions a.primary');
    await expect(demo).toHaveAttribute('href', 'https://demo.izipply.com');
    await expect(demo).toBeInViewport({ ratio: 1 });
    const ink = await page.locator('.ln-step .btn.primary').evaluate((button) => getComputedStyle(button).color);
    await expect(demo).toHaveCSS('color', ink);
    expect(await overflow(), locale).toBe(0);
    await page.locator('.ln-step button').click();
    await expect(page.locator('#ln-work-mode')).toBeVisible();
    expect(await overflow(), locale).toBe(0);
  }
});
