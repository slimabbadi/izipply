import { normalizeCode } from './pairing-code';
import { syncProblem } from './sync-error';
import { DOWN, serverOrigin, UNREACHABLE } from './sync-status';

// Cloudflare Tunnel and other proxies answer these while the server behind them is down or restarting.
const PROXY_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

export const BAD_CODE = 'That code didn’t work. Check it, or create a new one in Settings on your server.';

/**
 * Trades the one-time code from the server's Settings for a device token. Nothing is stored here: the caller turns
 * on sync with the result. The code is sent once, to the server address typed beside it, and not logged.
 */
export async function exchangePairingCode(rawUrl: string, rawCode: string): Promise<{ url: string; token: string }> {
  const url = serverOrigin(rawUrl);
  if (!url) throw syncProblem('Enter the server’s HTTPS address, without a path.');
  const code = normalizeCode(rawCode);
  if (!code) throw syncProblem('Enter the 8-character code from your server’s Settings, such as ABCD-2345.');
  let response: Response;
  try {
    response = await fetch(new URL('/api/pair', url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw syncProblem(UNREACHABLE, { cause: error });
  }
  if (PROXY_DOWN.has(response.status)) throw syncProblem(DOWN);
  if (response.status === 401) throw syncProblem(BAD_CODE);
  if (response.status === 429) throw syncProblem('Too many tries. Wait a few minutes, then enter a new code.');
  // A server from before pairing codes has no such route.
  if (response.status === 404 || response.status === 405) {
    throw syncProblem('This server can’t pair with a code yet. Update it, or paste a device token instead.');
  }
  if (!response.ok) throw syncProblem('The server couldn’t pair this browser. Check that it is running the latest izipply version.');
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- an empty or non-JSON body is read as "no token" just below
  const reply: unknown = await response.json().catch(() => undefined);
  const token = typeof reply === 'object' && reply !== null && 'token' in reply ? reply.token : undefined;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw syncProblem('The server returned something that isn’t an izipply token. Check the server address.');
  }
  return { url, token };
}
