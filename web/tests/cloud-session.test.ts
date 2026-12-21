// @vitest-environment node
import { afterAll, expect, it, vi } from 'vitest';
import { freshDb } from './pglite';
import { cloudAccounts, waitlistSignups } from '@/lib/db/schema';
import { cloudUserId, getAuth, viewer } from '@/lib/auth';
import { GET, POST } from '@/app/api/auth/[...all]/route';

const { db, memory } = freshDb();
const headers = new Headers();
vi.mock('next/headers', () => ({ headers: async () => headers }));
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'test-cookies' }) }));
vi.mock('@/lib/db/accounts', () => ({ accountDatabase: () => db }));
afterAll(async () => {
  vi.unstubAllEnvs();
  await memory.close();
});

const cookies = (response: Response) => response.headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; ');

it('binds the signed Google session to the invited account and rechecks revocation', async () => {
  const origin = 'https://cloud.example.org';
  vi.stubEnv('DEPLOYMENT_MODE', 'cloud');
  vi.stubEnv('BETTER_AUTH_URL', origin);
  vi.stubEnv('BETTER_AUTH_SECRET', crypto.randomUUID());
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
  const email = 'invited@example.org';
  await db.insert(waitlistSignups).values({ email, locale: 'de', consentVersion: '1', invitedAt: new Date() });
  const auth = getAuth();
  const context = await auth.$context;
  const [google] = context.socialProviders;
  const profile = { sub: 'google-sub', email, email_verified: true, name: 'Owner' };
  const map = auth.options.socialProviders.google.mapProfileToUser;
  vi.spyOn(google, 'validateAuthorizationCode').mockResolvedValue({ accessToken: 'test' });
  vi.spyOn(google, 'getUserInfo').mockImplementation(async () => ({
    data: profile,
    user: { name: profile.name, email, emailVerified: true, ...await map(profile as Parameters<typeof map>[0]) },
  }));
  const start = await auth.api.signInSocial({ body: { provider: 'google', callbackURL: '/' }, asResponse: true });
  const state = new URL((await start.json()).url).searchParams.get('state');
  const callback = await GET(new Request(origin + '/api/auth/callback/google?code=test&state=' + state, {
    headers: { cookie: cookies(start) },
  }));
  expect(callback.status).toBe(302);
  headers.set('cookie', cookies(callback));
  const [created] = await db.select({ id: cloudAccounts.id }).from(cloudAccounts);
  expect(await cloudUserId()).toBe(created.id);
  expect(await viewer()).toBe('owner');
  const forged = await POST(new Request(origin + '/api/auth/update-user', {
    method: 'POST', headers, body: JSON.stringify({ cloudId: crypto.randomUUID() }),
  }));
  expect(forged.status).toBe(404);
  await db.update(waitlistSignups).set({ invitedAt: null });
  expect(await viewer()).toBe('nobody');
});
