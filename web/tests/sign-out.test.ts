import { describe, expect, it, vi } from 'vitest';

const signOut = vi.hoisted(() => vi.fn(async () => ({ success: true })));
const headers = vi.hoisted(() => vi.fn(async () => new Headers()));
const redirect = vi.hoisted(() => vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
}));

vi.mock('next/headers', () => ({ headers }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: { signOut } }) }));
vi.mock('@/lib/db', () => ({ db: {} }));

const { signOutAction } = await import('@/lib/actions');

describe('signing out', () => {
  it('ends the session and redirects to the sign-in page', async () => {
    await expect(signOutAction()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(headers).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledWith({ headers: expect.any(Headers) });
    expect(redirect).toHaveBeenCalledWith('/sign-in');
  });
});
