import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { AccountDetails } from './account';
import { deploymentMode, isVerifiedOwner } from './deployment';
import { DEMO_OWNER, isDemoMode } from './demo/mode';

const WEEK = 7 * 24 * 60 * 60;

// The browser session is encrypted. Only the Google callback can issue a Cloud identity.
const createAuth = () => betterAuth({
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      async mapProfileToUser(profile) {
        if (deploymentMode() !== 'cloud') return {};
        const { accountDatabase } = await import('./db/accounts');
        const { resolveCloudAccount } = await import('./waitlist');
        const cloudId = await resolveCloudAccount(accountDatabase(), {
          sub: profile.sub, email: profile.email, emailVerified: profile.email_verified === true,
        });
        if (!cloudId) throw new Error('This Google account is not invited');
        return { cloudId };
      },
    },
  },
  user: { additionalFields: { cloudId: { type: 'string', required: false } } },
  session: { cookieCache: { enabled: true, maxAge: WEEK, strategy: 'jwe', refreshCache: true } },
  account: { storeStateStrategy: 'cookie' },
  advanced: { useSecureCookies: process.env.NODE_ENV === 'production' ? true : undefined },
  plugins: [nextCookies()],
});

let auth: ReturnType<typeof createAuth> | undefined;
export const getAuth = () => (auth ??= createAuth());

type Viewer = 'owner' | 'stranger' | 'nobody';

const isLoopbackUrl = (url: string | undefined) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url ?? '');

const skipSignIn = () =>
  deploymentMode() === 'self-hosted' && process.env.DEV_SKIP_SIGN_IN === '1'
  && (process.env.NODE_ENV === 'development' || isLoopbackUrl(process.env.BETTER_AUTH_URL));

/** Decoded once per request: viewer, requireOwner and the sidebar account row read the same session. */
const readSession = cache(async () => {
  if (isDemoMode() || skipSignIn()) return null;
  const requestHeaders = await headers();
  return getAuth().api.getSession({ headers: requestHeaders });
});

export const cloudUserId = cache(async (): Promise<string | null> => {
  if (deploymentMode() !== 'cloud') return null;
  const session = await readSession();
  if (!session?.user.emailVerified || !session.user.cloudId) return null;
  const { accountDatabase } = await import('./db/accounts');
  const { activeCloudAccount } = await import('./waitlist');
  return activeCloudAccount(accountDatabase(), session.user.cloudId, session.user.email);
});

export async function viewer(): Promise<Viewer> {
  if (deploymentMode() === 'cloud') return await cloudUserId() ? 'owner' : 'nobody';
  // The demo has no sign-in: every visitor is the fixed demo owner, and /sign-in redirects into the app.
  if (isDemoMode()) {
    // Reading request headers keeps every demo page request-time rendered, like a session-backed page.
    await headers();
    return 'owner';
  }
  if (skipSignIn()) return 'owner';
  const session = await readSession();
  if (!session) return 'nobody';
  const { email, emailVerified } = session.user;
  return isVerifiedOwner(email, emailVerified) ? 'owner' : 'stranger';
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
