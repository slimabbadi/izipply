import { chromium } from '@playwright/test';

const PATH = '/jobs/demo-applied-today';
const COOKIE = 'jobfill_demo_visitor';
const INITIAL_STATUS = 'Applied';
const CHANGED_STATUS = 'Interviewing';

function normalizeBase(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`The base URL must be http or https: ${raw}`);
  }
  const base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  return base;
}

const bases = process.argv.slice(2).map(normalizeBase);
if (bases.length === 0) {
  console.error('Usage: node scripts/demo-smoke.mjs <baseUrl> [baseUrl...]');
  process.exit(2);
}

let baseCursor = 0;
function nextBase() {
  const base = bases[baseCursor % bases.length];
  baseCursor += 1;
  return base;
}

function fail(message) {
  throw new Error(message);
}

function parseVisitorCookie(header) {
  if (!header) return undefined;
  for (const part of header.split(/,(?=\s*jobfill_demo_visitor=|\s*\w[\w-]*=)/)) {
    const match = /(?:^|[;,]\s*)jobfill_demo_visitor=([^;,\s]+)/.exec(part);
    if (match) return match[1];
  }
  return undefined;
}

async function visitorCookieFromResponse(response) {
  if (!response) return undefined;
  const headers = typeof response.headersArray === 'function'
    ? await response.headersArray()
    : Object.entries(await response.headers()).map(([name, value]) => ({ name, value }));
  for (const header of headers) {
    if (header.name.toLowerCase() === 'set-cookie') {
      const cookie = parseVisitorCookie(header.value);
      if (cookie) return cookie;
    }
  }
  return undefined;
}

/**
 * A production build sets the visitor cookie Secure. The browsers refuse to send a Secure cookie
 * back over http://localhost:port, so after capturing the exact signed value from the response we
 * add it to the context with secure set by the URL scheme. The app's cookie is unchanged.
 */
async function rememberVisitorCookie(context, value) {
  const domains = new Map();
  for (const base of bases) {
    const url = new URL(base);
    if (!domains.has(url.hostname)) domains.set(url.hostname, url.protocol === 'https:');
  }
  await context.addCookies([...domains].map(([domain, secure]) => ({
    name: COOKIE,
    value,
    domain,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure,
  })));
}

function watchPage(page, label, problems) {
  page.on('pageerror', (error) => problems.push(`${label} pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${label} HTTP ${response.status()} ${response.url()}`);
  });
}

async function pressedOnPage(page) {
  const buttons = page.locator('[role="group"][aria-label="Status"] button[aria-pressed="true"]');
  await buttons.first().waitFor({ state: 'attached', timeout: 15_000 });
  return (await buttons.allTextContents()).map((text) => text.trim());
}

function statusFromHtml(html) {
  const group = /<div[^>]*aria-label="Status"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1];
  if (!group) return null;
  const match = /<button[^>]*aria-pressed="true"[^>]*>([^<]+)/.exec(group);
  return match ? match[1].trim() : null;
}

async function readStatus(request, base) {
  const response = await request.get(`${base}${PATH}`);
  if (response.status() !== 200) return { status: response.status(), value: null };
  return { status: response.status(), value: statusFromHtml(await response.text()) };
}

async function openPage(browser, label, problems) {
  const context = await browser.newContext();
  const page = await context.newPage();
  watchPage(page, label, problems);
  const base = nextBase();
  const response = await page.goto(`${base}${PATH}`, { waitUntil: 'networkidle' });
  if (!response || response.status() !== 200) {
    fail(`Visitor ${label} first load answered ${response?.status() ?? 'no response'} on ${base}`);
  }
  const cookie = await visitorCookieFromResponse(response);
  if (!cookie) fail(`Visitor ${label} did not receive a ${COOKIE} cookie on first load.`);
  await rememberVisitorCookie(context, cookie);
  const status = await pressedOnPage(page);
  if (!status.includes(INITIAL_STATUS)) {
    fail(`Visitor ${label} started at ${JSON.stringify(status)}, expected ${INITIAL_STATUS}.`);
  }
  return { context, page, cookie, base };
}

async function reloadPage(visitor, label) {
  const base = nextBase();
  const response = await visitor.page.goto(`${base}${PATH}`, { waitUntil: 'networkidle' });
  if (!response || response.status() !== 200) {
    fail(`Visitor ${label} reload answered ${response?.status() ?? 'no response'} on ${base}`);
  }
  const cookie = await visitorCookieFromResponse(response);
  if (cookie) {
    visitor.cookie = cookie;
    await rememberVisitorCookie(visitor.context, cookie);
  }
  return { base, status: await pressedOnPage(visitor.page) };
}

async function main(browser) {
  const problems = [];
  const timings = {};

  const coldStart = performance.now();
  const visitorA = await openPage(browser, 'A', problems);
  timings.cold = Math.round(performance.now() - coldStart);
  console.log(`A started on ${visitorA.base}: ${INITIAL_STATUS}`);

  const visitorC = await openPage(browser, 'C', problems);
  console.log(`C started on ${visitorC.base}: ${INITIAL_STATUS}`);

  const warmStart = performance.now();
  const warmed = await reloadPage(visitorA, 'A');
  timings.warm = Math.round(performance.now() - warmStart);
  if (!warmed.status.includes(INITIAL_STATUS)) {
    fail(`Visitor A changed before the edit: ${JSON.stringify(warmed.status)} on ${warmed.base}`);
  }
  console.log(`A reloaded on ${warmed.base}: ${INITIAL_STATUS}`);

  const postPromise = visitorA.page.waitForResponse((response) => response.request().method() === 'POST');
  await visitorA.page
    .locator('[role="group"][aria-label="Status"]')
    .getByRole('button', { name: CHANGED_STATUS, exact: true })
    .click();
  const post = await postPromise;
  if (post.status() >= 400) fail(`Visitor A status change answered HTTP ${post.status()}.`);
  await post.finished().catch(() => {});
  await visitorA.page.waitForTimeout(300);
  console.log(`A changed status (POST ${post.status()})`);

  const afterReload = await reloadPage(visitorA, 'A');
  if (!afterReload.status.includes(CHANGED_STATUS)) {
    fail(`Visitor A lost the change after reload: ${JSON.stringify(afterReload.status)} on ${afterReload.base}`);
  }
  console.log(`A after reload on ${afterReload.base}: ${CHANGED_STATUS}`);

  const cAfterChange = await reloadPage(visitorC, 'C');
  if (!cAfterChange.status.includes(INITIAL_STATUS)) {
    fail(`Visitor C saw A's change: ${JSON.stringify(cAfterChange.status)} on ${cAfterChange.base}`);
  }
  console.log(`C after A's change on ${cAfterChange.base}: ${INITIAL_STATUS}`);

  const reads = await Promise.all(Array.from({ length: 12 }, async () => {
    const base = nextBase();
    return { base, ...(await readStatus(visitorA.context.request, base)) };
  }));
  const tally = {};
  for (const read of reads) {
    if (read.status !== 200) fail(`A parallel read answered HTTP ${read.status} on ${read.base}.`);
    const key = read.value ?? 'null';
    tally[key] = (tally[key] ?? 0) + 1;
  }
  console.log(`A x12 parallel: ${JSON.stringify(tally)}`);
  const wrongReads = reads.filter((read) => read.value !== CHANGED_STATUS);
  if (wrongReads.length > 0) {
    fail(`A x12 parallel had ${wrongReads.length} reads without ${CHANGED_STATUS}: ${JSON.stringify(wrongReads)}`);
  }

  const crowdStart = performance.now();
  const crowd = await Promise.all(Array.from({ length: 12 }, async (_, index) => {
    const base = nextBase();
    const context = await browser.newContext();
    const started = performance.now();
    try {
      const response = await context.request.get(`${base}${PATH}`);
      const elapsed = Math.round(performance.now() - started);
      let value = null;
      if (response.status() === 200) value = statusFromHtml(await response.text());
      return { index, base, status: response.status(), elapsed, value };
    } finally {
      await context.close();
    }
  }));
  timings.crowd = Math.round(performance.now() - crowdStart);
  timings.crowdMax = Math.max(...crowd.map((entry) => entry.elapsed));
  const badCrowd = crowd.filter((entry) => entry.status !== 200 || entry.value !== INITIAL_STATUS);
  if (badCrowd.length > 0) {
    fail(`New visitors failed: ${JSON.stringify(badCrowd)}`);
  }
  console.log(`12 new visitors at once: ${crowd.length} x HTTP 200 (${INITIAL_STATUS})`);

  const afterCrowd = await Promise.all(Array.from({ length: 6 }, async () => {
    const base = nextBase();
    return { base, ...(await readStatus(visitorA.context.request, base)) };
  }));
  const lostAfterCrowd = afterCrowd.filter((read) => read.status !== 200 || read.value !== CHANGED_STATUS);
  if (lostAfterCrowd.length > 0) {
    fail(`Visitor A lost the change after the crowd: ${JSON.stringify(lostAfterCrowd)}`);
  }
  const finalReload = await reloadPage(visitorA, 'A');
  if (!finalReload.status.includes(CHANGED_STATUS)) {
    fail(`Visitor A lost the change after the crowd on reload: ${JSON.stringify(finalReload.status)} on ${finalReload.base}`);
  }
  const finalC = await reloadPage(visitorC, 'C');
  if (!finalC.status.includes(INITIAL_STATUS)) {
    fail(`Visitor C saw A's change after the crowd: ${JSON.stringify(finalC.status)} on ${finalC.base}`);
  }
  console.log(`A after crowd: ${CHANGED_STATUS} (6 reads + reload); C: ${INITIAL_STATUS}`);

  for (const base of bases) {
    const get = await visitorA.context.request.get(`${base}/api/sync`);
    if (get.status() !== 404) fail(`GET ${base}/api/sync answered HTTP ${get.status()}, expected 404.`);
    const postSync = await visitorA.context.request.post(`${base}/api/sync`);
    if (postSync.status() !== 404) fail(`POST ${base}/api/sync answered HTTP ${postSync.status()}, expected 404.`);
  }
  console.log(`/api/sync is 404 on ${bases.length} base${bases.length === 1 ? '' : 's'}`);

  if (problems.length > 0) fail(`Page errors: ${problems.join('; ')}`);
  console.log(`cold: ${timings.cold} ms`);
  console.log(`warm: ${timings.warm} ms`);
  console.log(`crowd max: ${timings.crowdMax} ms (12 new visitors, total ${timings.crowd} ms)`);
}

let browser;
try {
  browser = await chromium.launch();
  await main(browser);
  console.log('PASS');
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch((error) => console.error('Could not close the browser:', error));
}
