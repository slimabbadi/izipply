import { signInSkipped } from '../auth';
import { isDemoMode } from '../demo/mode';

export interface DeskConfig {
  /** Where the review desk answers, with no trailing slash. It never reaches the browser. */
  origin: string;
  token: string;
}

type Env = Record<string, string | undefined>;

/** Plain http would send the token and the answers in the clear, so it is allowed only where Tailscale encrypts it. */
function encrypted(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  const host = url.hostname;
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.ts.net')) return true;
  const [a, b] = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)?.slice(1).map(Number) ?? [];
  return a === 127 || (a === 100 && b! >= 64 && b! <= 127);
}

/**
 * The connection to the review desk on the owner's computer, or null while it is off. It needs both settings,
 * and stays off wherever a visitor is not a verified Google owner: the demo, the landing-only site and the
 * development sign-in bypass.
 */
export function deskConfig(env: Env = process.env): DeskConfig | null {
  if (isDemoMode(env) || signInSkipped(env) || env.SITE_LANDING_ONLY === '1') return null;
  const token = env.PROLIFE_DESK_TOKEN?.trim() ?? '';
  const url = URL.parse(env.PROLIFE_DESK_URL?.trim() ?? '');
  // An address and nothing else: a login, path or query in it is a mistake, not something to send requests to.
  if (!/^[\x21-\x7e]+$/.test(token) || !url || !encrypted(url) || url.href !== `${url.origin}/`) return null;
  return { origin: url.origin, token };
}
