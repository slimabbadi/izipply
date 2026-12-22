import { notificationFeed } from '@shared/notifications-protocol';
import { VERSION_HEADER } from '@shared/version';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { db } from '@/lib/db';
import { canSync } from '@/lib/device-tokens';
import { matchesIfNoneMatch, strongEtag } from '@/lib/etag';
import { waitingNotifications } from '@/lib/notifications';
import { release } from '@/lib/telemetry';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const signedIn = async () => (await viewer()) === 'owner';

export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if (!(await canSync(db, request.headers.get('authorization'), signedIn))) {
    return json({ error: 'Sign in or provide a valid device token.' }, 401);
  }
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
