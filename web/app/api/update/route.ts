import { newerRelease } from '@shared/version';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { latestRelease } from '@/lib/latest-release';
import { clientKey, createRateLimiter } from '@/lib/rate-limit';
import { readUpdateStatus, requestUpdate, selfUpdateEnabled } from '@/lib/self-update';
import { logError, logInfo, release } from '@/lib/telemetry';

const triggerLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000, maxKeys: 100 });

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Current release and host-updater status. Owner-only; never calls GitHub. */
export async function GET() {
  if (isDemoMode()) return demoBlockedResponse();
  if ((await viewer()) !== 'owner') return json({ error: 'Sign in to check update status.' }, 401);
  return json({
    running: release(),
    enabled: selfUpdateEnabled(),
    status: readUpdateStatus(),
  });
}

/** Triggers a host-side update to the latest GitHub release when configured on the Pi. */
export async function POST(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if ((await viewer()) !== 'owner') return json({ error: 'Sign in to update izipply.' }, 401);
  if (!selfUpdateEnabled()) return json({ error: 'In-app updates are not enabled on this server.' }, 400);
  if (!triggerLimiter.allow(clientKey(request.headers))) {
    return json({ error: 'Too many update requests. Wait a few minutes and try again.' }, 429);
  }

  const running = release();
  let latest: string;
  try {
    latest = await latestRelease(request.signal);
  } catch (error) {
    logError('update.check_failed', { service: 'web', error: error instanceof Error ? error.message : String(error) });
    return json({ error: 'GitHub didn’t answer. Try again later.' }, 502);
  }

  if (!newerRelease(latest, running)) {
    return json({ running, latest, status: { state: 'done', target: running } }, 200);
  }

  try {
    const status = requestUpdate(latest);
    logInfo('update.requested', { service: 'web', running, target: latest });
    return json({ running, latest, status }, 202);
  } catch (error) {
    logError('update.request_failed', { service: 'web', error: error instanceof Error ? error.message : String(error) });
    return json({ error: 'Could not start the update on this server.' }, 500);
  }
}
