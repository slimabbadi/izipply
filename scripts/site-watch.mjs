// Checks the public website and the demo every few hours so an outage opens a GitHub issue.
// Plain Node and built-in fetch only: the workflow needs no pnpm install. Responses are not quoted in the
// failure summary because the repository is public; only the URL and what was expected are reported.
// Usage: node scripts/site-watch.mjs [--markdown <file>]
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const REQUEST_TIMEOUT_MS = 20_000;
export const RETRY_DELAY_MS = 2 * 60_000;

export const SITE_CHECKS = [
  { url: 'https://izipply.com/en', status: 200, demoCta: true },
  { url: 'https://izipply.com/de', status: 200, demoCta: true },
  { url: 'https://izipply.com/en/how-it-works', status: 200 },
  { url: 'https://izipply.com/sitemap.xml', status: 200 },
  { url: 'https://izipply.com/robots.txt', status: 200 },
  { url: 'https://izipply.com/board', status: 404 },
  {
    url: 'https://izipply.com/en/demo',
    status: 308,
    location: 'https://demo.izipply.com/',
    redirect: 'manual',
  },
];

export const DEMO_CHECKS = [
  {
    url: 'https://demo.izipply.com/jobs/demo-applied-today',
    status: 200,
    pressedStatus: 'Applied',
  },
];

export const CHECKS = [...SITE_CHECKS, ...DEMO_CHECKS];

// The page links to the demo in several places, so checking the address alone would miss a
// missing hero CTA. Look for the link inside the hero's ln-actions row instead.
// web/tests/waitlist.test.ts runs this against the rendered page, so a redesign that moves the
// CTA fails there before it fails a deploy.
export function hasDemoCta(html) {
  const cta = /<div\b[^>]*\bclass=("|')[^"']*\bln-actions\b[^"']*\1[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (!cta) return false;
  return /<a\b[^>]*\bhref=("|')https:\/\/demo\.izipply\.com\/?\1/i.test(cta[2]);
}

// Same parser as scripts/demo-smoke.mjs: a page can answer 200 while the app shows an error.
function statusFromHtml(html) {
  const group = /<div[^>]*aria-label="Status"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1];
  if (!group) return null;
  const match = /<button[^>]*aria-pressed="true"[^>]*>([^<]+)/.exec(group);
  return match ? match[1].trim() : null;
}

function describeCheck(check) {
  if (check.location !== undefined) return `HTTP ${check.status} to ${check.location}`;
  if (check.pressedStatus !== undefined) return `HTTP ${check.status} with ${check.pressedStatus} pressed`;
  if (check.demoCta) return `HTTP ${check.status} with the homepage demo call to action`;
  return `HTTP ${check.status}`;
}

function successDetail(check) {
  if (check.location !== undefined) return `HTTP ${check.status} to ${check.location}`;
  if (check.pressedStatus !== undefined) return `HTTP ${check.status}, ${check.pressedStatus} pressed`;
  if (check.demoCta) return `HTTP ${check.status}, homepage demo call to action present`;
  return `HTTP ${check.status}`;
}

// Equivalent URLs match: Vercel answers the demo redirect with `https://demo.izipply.com` (no trailing slash).
function sameLocation(actual, expected) {
  if (actual === null) return false;
  try {
    return new URL(actual).href === new URL(expected).href;
  } catch {
    return false;
  }
}

class TimeoutError extends Error {}

async function checkOnce(check, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(`timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const work = (async () => {
    const init = { signal: controller.signal };
    if (check.redirect !== undefined) init.redirect = check.redirect;
    const response = await fetchImpl(check.url, init);
    if (response.status !== check.status) {
      return { ok: false, reason: `expected HTTP ${check.status}, got HTTP ${response.status}` };
    }
    if (check.location !== undefined) {
      const location = response.headers?.get?.('location') ?? null;
      if (!sameLocation(location, check.location)) {
        return {
          ok: false,
          reason: location === null
            ? `expected redirect to ${check.location}, got no location`
            : `expected redirect to ${check.location}, got another location`,
        };
      }
    }
    if (check.pressedStatus !== undefined) {
      const html = await response.text();
      if (statusFromHtml(html) !== check.pressedStatus) {
        return {
          ok: false,
          reason: `expected ${check.pressedStatus} pressed in the Status group, page did not show it`,
        };
      }
    }
    if (check.demoCta) {
      const html = await response.text();
      if (!hasDemoCta(html)) {
        return { ok: false, reason: 'homepage is missing the demo call to action' };
      }
    }
    return { ok: true, detail: successDetail(check) };
  })();
  try {
    return await Promise.race([work, timeout]);
  } catch (error) {
    if (error instanceof TimeoutError || controller.signal.aborted) {
      return { ok: false, reason: `timed out after ${timeoutMs} ms` };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `request failed: ${message.replace(/\s+/g, ' ').trim() || 'unknown error'}` };
  } finally {
    clearTimeout(timer);
  }
}

function toResult(check, outcome, attempts) {
  if (outcome.ok) {
    return { url: check.url, expected: describeCheck(check), ok: true, detail: outcome.detail, attempts };
  }
  return { url: check.url, expected: describeCheck(check), ok: false, reason: outcome.reason, attempts };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Markdown failure list for the GitHub issue body. Never includes response bodies, cookies or headers. */
export function formatFailureMarkdown(failures) {
  if (failures.length === 0) return '';
  return [
    'These live checks still failed on the second try:',
    '',
    ...failures.map((failure) => `- \`${failure.url}\` — ${failure.reason}`),
  ].join('\n');
}

export async function runSiteWatch(options = {}) {
  const {
    fetch = globalThis.fetch,
    sleep = defaultSleep,
    log = (line) => console.log(line),
    timeoutMs = REQUEST_TIMEOUT_MS,
    retryDelayMs = RETRY_DELAY_MS,
    retries = 1,
    checks = CHECKS,
  } = options;

  const results = await Promise.all(checks.map(async (check) => (
    toResult(check, await checkOnce(check, fetch, timeoutMs), 1)
  )));

  const retryIndexes = results
    .map((result, index) => (result.ok ? -1 : index))
    .filter((index) => index >= 0);
  if (retries > 0 && retryIndexes.length > 0) {
    await sleep(retryDelayMs);
    const retried = await Promise.all(retryIndexes.map((index) => (
      checkOnce(checks[index], fetch, timeoutMs)
    )));
    retryIndexes.forEach((index, position) => {
      results[index] = toResult(checks[index], retried[position], 2);
    });
  }

  for (const result of results) {
    if (result.ok) {
      const suffix = result.attempts > 1 ? ' (recovered on retry)' : '';
      log(`OK ${result.url} — ${result.detail}${suffix}`);
    } else {
      const suffix = result.attempts > 1 ? ' (still failing on retry)' : ' (failing on first check)';
      log(`FAIL ${result.url} — ${result.reason}${suffix}`);
    }
  }

  const failures = results
    .filter((result) => !result.ok)
    .map((result) => ({ url: result.url, expected: result.expected, reason: result.reason }));
  const ok = failures.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 1,
    results,
    failures,
    markdown: formatFailureMarkdown(failures),
  };
}

function parseArgs(argv) {
  let markdownPath = null;
  let scope = 'all';
  let retries = 1;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--markdown') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) return { error: 'Missing path after --markdown.' };
      markdownPath = value;
      index += 1;
      continue;
    }
    if (arg === '--scope') {
      const value = argv[index + 1];
      if (value !== 'site' && value !== 'all') {
        return { error: 'Missing or unknown value after --scope (expected site or all).' };
      }
      scope = value;
      index += 1;
      continue;
    }
    if (arg === '--no-retry') {
      retries = 0;
      continue;
    }
    return { error: `Unknown argument: ${arg}` };
  }
  return { markdownPath, scope, retries };
}

async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(parsed.error);
    console.error('Usage: node scripts/site-watch.mjs [--markdown <file>] [--scope site|all] [--no-retry]');
    return 2;
  }
  const result = await runSiteWatch({
    checks: parsed.scope === 'site' ? SITE_CHECKS : CHECKS,
    retries: parsed.retries,
  });
  if (parsed.markdownPath) {
    await writeFile(parsed.markdownPath, result.markdown ? `${result.markdown}\n` : '', 'utf8');
  }
  return result.exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
