import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { latestRelease } from '@/lib/latest-release';
import { logError, release } from '@/lib/telemetry';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** The release this server runs and the newest one on GitHub, asked for only when the owner checks. */
export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if ((await viewer()) !== 'owner') return json({ error: 'Sign in to check for updates.' }, 401);
  try {
    return json({ running: release(), latest: await latestRelease(request.signal) });
  } catch (error) {
    logError('version.check_failed', { service: 'web', error: error instanceof Error ? error.message : String(error) });
    return json({ error: 'GitHub didn’t answer.' }, 502);
  }
}
