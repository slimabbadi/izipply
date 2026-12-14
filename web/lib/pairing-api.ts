import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js';
import { z } from 'zod';
import type { Db } from './db';
import { redeemPairingCode } from './pairing';
import { clientKey, createRateLimiter } from './rate-limit';
import { logInfo, logWarn } from './telemetry';

/** One short JSON object: a code is 9 characters. */
const MAX_BODY_BYTES = 1024;
/** What a refusal says, whatever the reason: a wrong, used, expired or locked code all read the same. */
const REFUSED = 'That code didn’t work. Check it, or create a new one in Settings.';

/** The scheme a browser gives the origin of an extension's own pages. A web page has http(s), or "null". */
const EXTENSION_ORIGIN = /^(?:chrome-extension|moz-extension|safari-web-extension):\/\/[^/]+$/;

const body = z.object({ code: z.string().max(64) });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const reply = (status: number, payload: unknown, retryAfter?: number) =>
  Response.json(payload, {
    status,
    // No CORS headers are ever set: only an extension's background page, which needs none, can read the answer.
    headers: { 'cache-control': 'no-store', ...(retryAfter && { 'retry-after': String(retryAfter) }) },
  });

export interface PairHandlerOptions {
  /** Read on each request, so importing the route opens no database. */
  database: () => Db;
  /** Requests per caller address. Every request counts, so a flood from one address stops early. */
  perAddress?: { limit: number; windowMs: number };
  /** Failed exchanges from anywhere. Once spent, nobody can try until the window ends. */
  globalFailures?: { limit: number; windowMs: number };
}

/**
 * `POST /api/pair`: a one-time code in, a `sync` device token out. No session or token is needed, since the code
 * is the credential, so each request passes these checks in order:
 *
 * 1. An Origin header from a web page is refused. The caller must be the extension (or a tool with no Origin),
 *    so a page the owner visits can't run guesses from their browser.
 * 2. A per-address limit counts every request, and a global limit counts failed ones; both answer 429.
 * 3. The code is compared in constant time against the codes still live, and a wrong guess spends one of the
 *    attempts every live code has (see `redeemPairingCode`).
 *
 * Nothing logs the code or says why it failed.
 */
export function createPairHandler({ database, perAddress, globalFailures }: PairHandlerOptions) {
  const addresses = createRateLimiter({ ...(perAddress ?? { limit: 10, windowMs: 10 * 60_000 }), maxKeys: 5000 });
  const failureWindow = globalFailures ?? { limit: 30, windowMs: 10 * 60_000 };
  const failures = createRateLimiter({ ...failureWindow, maxKeys: 1 });

  return async function POST(request: Request): Promise<Response> {
    const origin = request.headers.get('origin');
    if (origin !== null && !EXTENSION_ORIGIN.test(origin)) {
      logWarn('pairing.refused', { service: 'web', reason: 'origin' });
      return reply(403, { error: 'This request isn’t allowed.' });
    }
    if (!addresses.allow(clientKey(request.headers)) || failures.exhausted('all')) {
      logWarn('pairing.refused', { service: 'web', reason: 'rate_limit' });
      return reply(429, { error: 'Too many attempts. Wait a few minutes and try again.' }, Math.ceil(failureWindow.windowMs / 1000));
    }
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, { error: 'Send the code as application/json.' });
    }
    // Read with a cap, so a body that never ends can't fill memory.
    const read = await readRequestBody(request, MAX_BODY_BYTES);
    const parsed = body.safeParse(read.tooLarge ? undefined : parseJson(read.text));

    const token = parsed.success ? await redeemPairingCode(database(), parsed.data.code) : undefined;
    if (!token) {
      failures.allow('all');
      logWarn('pairing.refused', { service: 'web', reason: 'bad_code' });
      return reply(401, { error: REFUSED });
    }
    logInfo('pairing.connected', { service: 'web' });
    return reply(200, { token });
  };
}
