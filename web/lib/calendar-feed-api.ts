import type { Db } from './db';
import { loadCalendarFeed } from './calendar-feed';
import { matchesIfNoneMatch, strongEtag } from './etag';
import { clientKey, createRateLimiter } from './rate-limit';
import { logError, logWarn } from './telemetry';

/** The route's one segment: `<token>.ics`, with a 256-bit base64url token. */
const CALENDAR_FEED_FILE = /^([A-Za-z0-9_-]{43})\.ics$/;
const PRIVATE_HEADERS = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
};
const ICS_TYPE = 'text/calendar; charset=utf-8';

/** Every refusal is the same empty 404, so a caller can't tell unknown, revoked and malformed tokens apart. */
const notFound = () => new Response(null, { status: 404, headers: PRIVATE_HEADERS });

export interface CalendarFeedOptions {
  /** Read on each request, so importing the route opens no database. */
  database: () => Db;
  /** Requests per caller address. Every request counts, including refusals. */
  perAddress?: { limit: number; windowMs: number };
}

interface RouteContext {
  params: Promise<{ token: string }>;
}

/**
 * `GET /api/calendar/<token>.ics`: the owner's private subscription feed. No session is needed —
 * the token in the path is the credential — and its hash is the only copy stored. The token is
 * never logged; a renamed or malformed segment, an unknown token and a replaced or turned-off
 * token all answer the same 404. GET builds the feed and records the fetch (at most hourly); HEAD
 * answers the same headers, including the ETag, without a body and records no fetch.
 */
export function createCalendarFeedHandler({ database, perAddress }: CalendarFeedOptions) {
  const window = perAddress ?? { limit: 120, windowMs: 60_000 };
  const addresses = createRateLimiter({ ...window, maxKeys: 5000 });

  async function answer(request: Request, context: RouteContext, withBody: boolean): Promise<Response> {
    if (!addresses.allow(clientKey(request.headers))) {
      logWarn('calendar_feed.refused', { service: 'web', reason: 'rate_limit' });
      return new Response(null, {
        status: 429,
        headers: { ...PRIVATE_HEADERS, 'retry-after': String(Math.ceil(window.windowMs / 1000)) },
      });
    }
    const raw = (await context.params).token;
    // Reject an oversized segment before touching the hash or the database.
    const match = raw.length === 47 ? CALENDAR_FEED_FILE.exec(raw) : null;
    if (!match) return notFound();
    const token = match[1]!;
    try {
      const ics = await loadCalendarFeed(database(), token, new Date(), withBody);
      if (ics === undefined) return notFound();
      const etag = strongEtag(ics);
      if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
        return new Response(null, { status: 304, headers: { ...PRIVATE_HEADERS, etag } });
      }
      return new Response(withBody ? ics : null, {
        status: 200,
        headers: { ...PRIVATE_HEADERS, 'content-type': ICS_TYPE, etag },
      });
    } catch (failure) {
      // Never pass the error through: a database message could carry query values, and the token stays secret.
      logError('calendar_feed.failed', { service: 'web', reason: failure instanceof Error ? failure.name : 'unknown' });
      return notFound();
    }
  }

  return {
    GET: (request: Request, context: RouteContext) => answer(request, context, true),
    HEAD: (request: Request, context: RouteContext) => answer(request, context, false),
    methodNotAllowed: (_request?: Request, _context?: RouteContext) => new Response(null, {
      status: 405,
      headers: { ...PRIVATE_HEADERS, allow: 'GET, HEAD' },
    }),
  };
}
