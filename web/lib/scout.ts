import { isDemoMode } from './demo/mode';

/**
 * The address of the owner's own Scout website, or null while the Scout page is off. The owner's browser opens it,
 * never this server, so it needs https like izipply itself: a browser shows no plain http page inside a secure one.
 */
export function scoutOrigin(env: Record<string, string | undefined> = process.env): string | null {
  if (isDemoMode(env) || env.SITE_LANDING_ONLY === '1') return null;
  const url = URL.parse(env.SCOUT_URL?.trim() ?? '');
  // An address and nothing else: a login, path or query in it is a mistake.
  return url?.protocol === 'https:' && url.href === `${url.origin}/` ? url.origin : null;
}
