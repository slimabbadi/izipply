import { describe, expect, it, vi } from 'vitest';

const signOut = vi.hoisted(() => vi.fn(async () => ({ success: true })));
const signInSocial = vi.hoisted(() => vi.fn(async () => ({ url: 'https://accounts.google.com/o/oauth2/auth?state=abc' })));
const headers = vi.hoisted(() => vi.fn(async () => new Headers()));
const redirect = vi.hoisted(() => vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
}));

vi.mock('next/headers', () => ({ headers }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: { signOut, signInSocial } }) }));
vi.mock('@/lib/db', () => ({ db: {} }));

const { signInAction, signOutAction } = await import('@/lib/actions');

describe('signing out', () => {
  it('ends the session and redirects to the sign-in page', async () => {
    await expect(signOutAction()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(headers).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledWith({ headers: expect.any(Headers) });
    expect(redirect).toHaveBeenCalledWith('/sign-in');
  });
});

describe('signing in', () => {
  it('sends Google back to the app root, inside the manifest scope', async () => {
    await expect(signInAction()).rejects.toThrow('NEXT_REDIRECT:https://accounts.google.com/o/oauth2/auth?state=abc');
    expect(signInSocial).toHaveBeenCalledWith({ body: { provider: 'google', callbackURL: '/' } });
    expect(redirect).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/auth?state=abc');
  });
});
