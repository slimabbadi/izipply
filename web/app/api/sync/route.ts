import { syncAccentMutation, syncCursor, syncMutation } from '@shared/sync-protocol';
import { writeAccent } from '@/lib/accent-store';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { db } from '@/lib/db';
import { canSync } from '@/lib/device-tokens';
import { CHANNEL, notify } from '@/lib/live';
import { clientKey, createRateLimiter } from '@/lib/rate-limit';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { launch } from '@shared/tasks';

const MAX_SYNC_BODY_BYTES = 512 * 1024;
const authFailures = createRateLimiter({ limit: 30, windowMs: 10 * 60_000, maxKeys: 5000 });
const syncRequests = createRateLimiter({ limit: 600, windowMs: 60_000, maxKeys: 1000 });

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const signedIn = async () => (await viewer()) === 'owner';
const allowed = (request: Request) => canSync(db, request.headers.get('authorization'), signedIn);

async function authorize(request: Request): Promise<Response | null> {
  const ip = clientKey(request.headers);
  if (!(await allowed(request))) {
    // Checked after the token, so bad attempts from a shared address never shut out a browser with a good one.
    if (!authFailures.allow(ip)) return json({ error: 'Too many failed attempts. Try again later.' }, 429);
    return json({ error: 'Sign in or provide a valid device token.' }, 401);
  }
  if (!syncRequests.allow(ip)) return json({ error: 'Too many sync requests. Try again in a minute.' }, 429);
  return null;
}

export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  const denied = await authorize(request);
  if (denied) return denied;
  const raw = new URL(request.url).searchParams.get('cursor') ?? '0';
  const cursor = syncCursor.safeParse(/^\d+$/.test(raw) ? Number(raw) : NaN);
  if (!cursor.success) return json({ error: 'Use a nonnegative integer for the cursor.' }, 400);
  return json(await pullChanges(db, cursor.data));
}

export async function POST(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  const denied = await authorize(request);
  if (denied) return denied;
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: 'Send the job change as application/json.' }, 415);
  }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_SYNC_BODY_BYTES) {
    return json({ error: 'The job change is too large.' }, 413);
  }
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- an unreadable body fails parsing below and gets the 400
  const rawText = await request.text().catch(() => undefined);
  if (rawText === undefined) return json({ error: 'Check the job change and try again.' }, 400);
  if (Buffer.byteLength(rawText, 'utf8') > MAX_SYNC_BODY_BYTES) {
    return json({ error: 'The job change is too large.' }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    body = undefined;
  }
  const accent = syncAccentMutation.safeParse(body);
  if (accent.success) {
    // The answer is what is stored after last-write-wins: the pushed choice, or the newer one that beat it.
    const stored = await writeAccent(db, accent.data.accent, accent.data.updatedAt);
    if (!stored) return json({ error: 'Check the accent colour and try again.' }, 400);
    // Open pages follow the extension's choice without a reload. A failed nudge only leaves them as they were.
    if (stored.value === accent.data.accent) launch('telling open pages about the accent colour', () => notify(db, CHANNEL.changed));
    return json(stored);
  }
  const mutation = syncMutation.safeParse(body);
  if (!mutation.success) return json({ error: 'Check the job change and try again.' }, 400);
  const change = await mutateJob(db, mutation.data);
  return change ? json(change) : json({ error: 'Job not found.' }, 404);
}
