// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('better-auth', () => ({
  betterAuth: () => ({ api: { getSession: async () => null } }),
}));
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({}) }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('DEV_SKIP_SIGN_IN in production mode', () => {
  it.each([
    'http://127.0.0.1:3400',
    'http://localhost:3400',
    'http://127.0.0.1',
  ])('allows owner access on loopback BETTER_AUTH_URL %s', async (url) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_SKIP_SIGN_IN', '1');
    vi.stubEnv('BETTER_AUTH_URL', url);
    const { viewer } = await import('@/lib/auth');
    await expect(viewer()).resolves.toBe('owner');
  });

  it.each([
    'https://izipply.example',
    'http://127.0.0.1.evil.example',
    'http://localhost.evil.example:3400',
    'https://127.0.0.1:3400',
    '',
  ])('refuses skip-sign-in for non-loopback or adversarial BETTER_AUTH_URL %j', async (url) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_SKIP_SIGN_IN', '1');
    vi.stubEnv('BETTER_AUTH_URL', url);
    const { viewer } = await import('@/lib/auth');
    await expect(viewer()).resolves.toBe('nobody');
  });

  it('refuses skip-sign-in when DEV_SKIP_SIGN_IN is not enabled', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_SKIP_SIGN_IN', '');
    vi.stubEnv('BETTER_AUTH_URL', 'http://127.0.0.1:3400');
    const { viewer } = await import('@/lib/auth');
    await expect(viewer()).resolves.toBe('nobody');
  });
});
