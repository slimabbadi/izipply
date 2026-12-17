// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CHECKS,
  REQUEST_TIMEOUT_MS,
  RETRY_DELAY_MS,
  runSiteWatch,
} from '../scripts/site-watch.mjs';

const DEMO_URL = 'https://demo.izipply.com/jobs/demo-applied-today';
const DEMO_HTML = '<div role="group" aria-label="Status">'
  + '<button aria-pressed="true">Applied</button>'
  + '<button aria-pressed="false">Interviewing</button>'
  + '</div>';

type FetchCall = { url: string; init?: RequestInit };

function recordingFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function urlResponse(url: string): Response {
  if (url === 'https://izipply.com/board') return new Response('not found', { status: 404 });
  if (url === 'https://izipply.com/en/demo') {
    return new Response(null, { status: 308, headers: { location: 'https://demo.izipply.com/' } });
  }
  if (url === DEMO_URL) return new Response(DEMO_HTML, { status: 200 });
  return new Response('<html>ok</html>', { status: 200 });
}

const noSleep = async () => {
  throw new Error('Should not wait on a healthy run');
};

describe('site-watch', () => {
  it('checks every URL in the table and exits 0 while both sites are healthy', async () => {
    const { fetchImpl, calls } = recordingFetch((url) => urlResponse(url));
    const logs: string[] = [];
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
    });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.failures).toEqual([]);
    expect(result.markdown).toBe('');
    expect(CHECKS.map((check) => check.url)).toEqual([
      'https://izipply.com/en',
      'https://izipply.com/de',
      'https://izipply.com/en/how-it-works',
      'https://izipply.com/sitemap.xml',
      'https://izipply.com/robots.txt',
      'https://izipply.com/board',
      'https://izipply.com/en/demo',
      DEMO_URL,
    ]);
    expect(calls.map((call) => call.url)).toEqual(CHECKS.map((check) => check.url));
    expect(calls.every((call) => call.init?.signal instanceof AbortSignal)).toBe(true);
    expect(calls.find((call) => call.url === 'https://izipply.com/en/demo')?.init?.redirect).toBe('manual');
    expect(logs).toHaveLength(CHECKS.length);
    for (const check of CHECKS) {
      expect(logs.some((line) => line.includes(check.url))).toBe(true);
    }
  });

  it('fails on a wrong status after a retry, names the URL, and leaks no body, cookie or header', async () => {
    const secretBody = 'secret-body-token';
    const calls: FetchCall[] = [];
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, init });
      if (url === 'https://izipply.com/en') {
        return new Response(`<html>${secretBody}</html>`, {
          status: 500,
          headers: {
            'set-cookie': 'session=secret-cookie-token',
            'x-secret': 'secret-header-token',
          },
        });
      }
      return urlResponse(url);
    };
    const sleeps: number[] = [];
    const logs: string[] = [];
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async (ms) => { sleeps.push(ms); },
      log: (line) => logs.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failures).toEqual([{
      url: 'https://izipply.com/en',
      expected: 'HTTP 200',
      reason: 'expected HTTP 200, got HTTP 500',
    }]);
    expect(sleeps).toEqual([RETRY_DELAY_MS]);
    expect(calls.filter((call) => call.url === 'https://izipply.com/en')).toHaveLength(2);
    expect(calls.filter((call) => call.url !== 'https://izipply.com/en')).toHaveLength(CHECKS.length - 1);
    expect(result.markdown).toContain('https://izipply.com/en');
    expect(result.markdown).toContain('HTTP 500');
    for (const leaked of [secretBody, 'secret-cookie-token', 'secret-header-token']) {
      expect(result.markdown).not.toContain(leaked);
    }
    expect(logs).toHaveLength(CHECKS.length);
    expect(logs.find((line) => line.includes('https://izipply.com/en'))).toContain('FAIL');
  });

  it('fails a URL that does not answer within its timeout', async () => {
    const { fetchImpl, calls } = recordingFetch((url) => (
      url === 'https://izipply.com/de' ? new Promise<Response>(() => {}) : urlResponse(url)
    ));
    const sleeps: number[] = [];
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async (ms) => { sleeps.push(ms); },
      log: () => {},
      timeoutMs: 10,
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failures).toEqual([{
      url: 'https://izipply.com/de',
      expected: 'HTTP 200',
      reason: 'timed out after 10 ms',
    }]);
    expect(sleeps).toEqual([RETRY_DELAY_MS]);
    expect(calls.filter((call) => call.url === 'https://izipply.com/de')).toHaveLength(2);
    expect(result.markdown).toContain('https://izipply.com/de');
  });

  it.each([
    ['a different status is pressed', '<div role="group" aria-label="Status">'
      + '<button aria-pressed="false">Applied</button>'
      + '<button aria-pressed="true">Interviewing</button></div>'],
    ['the Status group is missing', '<div role="group" aria-label="Other">'
      + '<button aria-pressed="true">Applied</button></div>'],
    ['Applied is pressed outside the Status group', '<div role="group" aria-label="Status">'
      + '<button aria-pressed="false">Applied</button></div>'
      + '<button aria-pressed="true">Applied</button>'],
  ])('fails when the demo page answers 200 but %s', async (_name, body) => {
    const fetchImpl = async (url: string): Promise<Response> => (
      url === DEMO_URL ? new Response(body, { status: 200 }) : urlResponse(url)
    );
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async () => {},
      log: () => {},
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({
      url: DEMO_URL,
      expected: 'HTTP 200 with Applied pressed',
      reason: expect.stringContaining('Applied'),
    });
    expect(result.markdown).toContain(DEMO_URL);
  });

  it('fails when /en/demo redirects somewhere else and does not put the actual location in the summary', async () => {
    const fetchImpl = async (url: string): Promise<Response> => (
      url === 'https://izipply.com/en/demo'
        ? new Response(null, { status: 308, headers: { location: 'https://elsewhere.example/' } })
        : urlResponse(url)
    );
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async () => {},
      log: () => {},
    });

    expect(result.exitCode).toBe(1);
    expect(result.failures).toEqual([{
      url: 'https://izipply.com/en/demo',
      expected: 'HTTP 308 to https://demo.izipply.com/',
      reason: 'expected redirect to https://demo.izipply.com/, got another location',
    }]);
    expect(result.markdown).not.toContain('elsewhere.example');
  });

  it('accepts the demo redirect without a trailing slash, as Vercel sends it live', async () => {
    const fetchImpl = async (url: string): Promise<Response> => (
      url === 'https://izipply.com/en/demo'
        ? new Response(null, { status: 308, headers: { location: 'https://demo.izipply.com' } })
        : urlResponse(url)
    );
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: noSleep,
      log: () => {},
    });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it('does not count a failure that is gone at the second check', async () => {
    const attempts = new Map<string, number>();
    const fetchImpl = async (url: string): Promise<Response> => {
      const count = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, count);
      if (url === 'https://izipply.com/robots.txt' && count === 1) {
        return new Response('temporarily unavailable', { status: 503 });
      }
      return urlResponse(url);
    };
    const sleeps: number[] = [];
    const logs: string[] = [];
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async (ms) => { sleeps.push(ms); },
      log: (line) => logs.push(line),
    });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.failures).toEqual([]);
    expect(result.markdown).toBe('');
    expect(sleeps).toEqual([RETRY_DELAY_MS]);
    expect(attempts.get('https://izipply.com/robots.txt')).toBe(2);
    expect([...attempts.values()].filter((count) => count > 1)).toHaveLength(1);
    expect(logs).toHaveLength(CHECKS.length);
    expect(logs.find((line) => line.includes('https://izipply.com/robots.txt'))).toContain('OK');
  });

  it('keeps failing when a URL fails at both checks and retries only that URL', async () => {
    const attempts = new Map<string, number>();
    const fetchImpl = async (url: string): Promise<Response> => {
      const count = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, count);
      if (url === 'https://izipply.com/en/demo') {
        return new Response(null, { status: 307, headers: { location: 'https://demo.izipply.com/' } });
      }
      return urlResponse(url);
    };
    const sleeps: number[] = [];
    const logs: string[] = [];
    const result = await runSiteWatch({
      fetch: fetchImpl,
      sleep: async (ms) => { sleeps.push(ms); },
      log: (line) => logs.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failures).toEqual([{
      url: 'https://izipply.com/en/demo',
      expected: 'HTTP 308 to https://demo.izipply.com/',
      reason: 'expected HTTP 308, got HTTP 307',
    }]);
    expect(sleeps).toEqual([RETRY_DELAY_MS]);
    expect(attempts.get('https://izipply.com/en/demo')).toBe(2);
    expect([...attempts.values()].filter((count) => count === 2)).toHaveLength(1);
    expect(logs).toHaveLength(CHECKS.length);
    expect(logs.find((line) => line.includes('https://izipply.com/en/demo'))).toContain('FAIL');
    expect(result.markdown).toContain('https://izipply.com/en/demo');
  });

  it('uses a 20 s timeout per request and a 2 min retry delay', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(20_000);
    expect(RETRY_DELAY_MS).toBe(120_000);
  });
});
