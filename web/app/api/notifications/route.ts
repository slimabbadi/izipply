import { notificationFeed } from '@shared/notifications-protocol';
import { viewer } from '@/lib/auth';
import { db } from '@/lib/db';
import { canSync } from '@/lib/device-tokens';
import { waitingNotifications } from '@/lib/notifications';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const signedIn = async () => (await viewer()) === 'owner';

export async function GET(request: Request) {
  if (!(await canSync(db, request.headers.get('authorization'), signedIn))) {
    return json({ error: 'Sign in or provide a valid device token.' }, 401);
  }
  return json(notificationFeed.parse(await waitingNotifications(db)));
}
