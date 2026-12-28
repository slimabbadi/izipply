import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { AccountDetails } from './account';
import { DEMO_OWNER, isDemoMode } from './demo/mode';

const WEEK = 7 * 24 * 60 * 60;

// No database: the session lives in an encrypted cookie, since only one person signs in.
const createAuth = () => betterAuth({
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    },
  },
  session: { cookieCache: { enabled: true, maxAge: WEEK, strategy: 'jwe', refreshCache: true } },
  account: { storeStateStrategy: 'cookie' },
  advanced: { useSecureCookies: process.env.NODE_ENV === 'production' ? true : undefined },
  plugins: [nextCookies()],
});

let auth: ReturnType<typeof createAuth> | undefined;
export const getAuth = () => (auth ??= createAuth());

type Viewer = 'owner' | 'stranger' | 'nobody';

const isLoopbackUrl = (url: string | undefined) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url ?? '');

/** True while development treats every visitor as the owner, without a Google account behind it. */
export const signInSkipped = (env: Record<string, string | undefined> = process.env) =>
  env.DEV_SKIP_SIGN_IN === '1'
  && (env.NODE_ENV === 'development' || isLoopbackUrl(env.BETTER_AUTH_URL));

/** Decoded once per request: viewer, requireOwner and the sidebar account row read the same session. */
const readSession = cache(async () => {
  if (isDemoMode() || signInSkipped()) return null;
  const requestHeaders = await headers();
  return getAuth().api.getSession({ headers: requestHeaders });
});

export async function viewer(): Promise<Viewer> {
  // The demo has no sign-in: every visitor is the fixed demo owner, and /sign-in redirects into the app.
  if (isDemoMode()) {
    // Reading request headers keeps every demo page request-time rendered, like a session-backed page.
    await headers();
    return 'owner';
  }
  if (signInSkipped()) return 'owner';
  const session = await readSession();
  if (!session) return 'nobody';
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const { email, emailVerified } = session.user;
  return owner && emailVerified && email.toLowerCase() === owner ? 'owner' : 'stranger';
}

/** Call at the top of every page and action that touches data. */
export async function requireOwner(): Promise<void> {
  if ((await viewer()) !== 'owner') redirect('/sign-in');
}

/** The signed-in owner's display details for the sidebar, or null when there is no session to name. */
export const account = cache(async (): Promise<AccountDetails | null> => {
  if ((await viewer()) !== 'owner') return null;
  if (isDemoMode()) return { ...DEMO_OWNER };
  const session = await readSession();
  if (!session) return null;
  const { name, email, image } = session.user;
  return {
    name: typeof name === 'string' ? name : '',
    email: typeof email === 'string' ? email : '',
    image: typeof image === 'string' ? image : null,
  };
});
