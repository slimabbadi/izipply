import { notificationFeed } from '@shared/notifications-protocol';
import { VERSION_HEADER } from '@shared/version';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { db } from '@/lib/db';
import { canSync } from '@/lib/device-tokens';
import { matchesIfNoneMatch, strongEtag } from '@/lib/etag';
import { waitingNotifications } from '@/lib/notifications';
import { clientKey, createRateLimiter } from '@/lib/rate-limit';
import { release } from '@/lib/telemetry';

const authFailures = createRateLimiter({ limit: 30, windowMs: 10 * 60_000, maxKeys: 5000 });
const feedRequests = createRateLimiter({ limit: 120, windowMs: 60_000, maxKeys: 1000 });

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const signedIn = async () => (await viewer()) === 'owner';

export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  const ip = clientKey(request.headers);
  if (!(await canSync(db, request.headers.get('authorization'), signedIn))) {
    // Checked after the token, so bad attempts from a shared address never shut out a browser with a good one.
    if (!authFailures.allow(ip)) return json({ error: 'Too many failed attempts. Try again later.' }, 429);
    return json({ error: 'Sign in or provide a valid device token.' }, 401);
  }
  if (!feedRequests.allow(ip)) return json({ error: 'Too many requests. Try again in a minute.' }, 429);
  const body = JSON.stringify(notificationFeed.parse(await waitingNotifications(db)));
  const etag = strongEtag(body);
  if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers: { 'cache-control': 'no-store', etag } });
  }
  return new Response(body, {
    status: 200,
    headers: { 'cache-control': 'no-store', 'content-type': 'application/json', etag, [VERSION_HEADER]: release() },
  });
}
