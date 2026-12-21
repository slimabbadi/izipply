// @vitest-environment jsdom
// The sign-in page: what each kind of visitor is offered, and that the owner never sees it.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const viewer = vi.hoisted(() => vi.fn<() => Promise<'owner' | 'stranger' | 'nobody'>>());
const redirect = vi.hoisted(() => vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
}));
const signInAction = vi.hoisted(() => vi.fn());
const signOutAction = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/lib/auth', () => ({ viewer }));
vi.mock('@/lib/actions', () => ({ signInAction, signOutAction }));

const { default: SignIn } = await import('@/app/(app)/sign-in/page');

const page = async () => {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(await SignIn()), 'text/html');
  return { doc, buttons: [...doc.querySelectorAll('form button')].map((button) => button.textContent) };
};

describe('sign-in page', () => {
  it('offers a signed-out visitor one way in, under the brand and a "Sign in" heading', async () => {
    viewer.mockResolvedValue('nobody');
    const { doc, buttons } = await page();
    expect(doc.querySelector('h1')!.textContent).toBe('Sign in');
    expect(doc.querySelector('[role="img"][aria-label="izipply"]')).not.toBeNull();
    expect(buttons).toEqual(['Sign in with Google']);
  });

  it('tells someone signed in with another account that the list is private, and offers only a switch', async () => {
    viewer.mockResolvedValue('stranger');
    const { doc, buttons } = await page();
    expect(doc.body.textContent).toContain('isn’t the owner’s');
    expect(buttons).toEqual(['Use another account']);
  });

  it.each(['nobody', 'stranger'] as const)('submits its form when a %s presses the button', async (who) => {
    viewer.mockResolvedValue(who);
    const { doc } = await page();
    // The shared Button defaults to type="button", which leaves the form unsent and the owner locked out.
    expect(doc.querySelector('form button')!.getAttribute('type')).toBe('submit');
  });

  it('sends the owner straight to Home', async () => {
    viewer.mockResolvedValue('owner');
    await expect(SignIn()).rejects.toThrow('NEXT_REDIRECT:/');
  });
});
