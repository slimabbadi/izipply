// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountMenu } from '@/components/account-menu';
import { ACCOUNT_UNKNOWN, accountEmail, accountName, avatarUrl, initials } from '@/lib/account';
import { click, mount, submit } from './fixtures/dom';

const nextMock = vi.hoisted(() => ({ path: '/', phone: false }));

vi.mock('next/navigation', () => ({ usePathname: () => nextMock.path }));
vi.mock('next/link', () => ({
  default: ({ href, onClick, children, ...rest }: {
    href: string;
    onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
    children: React.ReactNode;
  } & Record<string, unknown>) => createElement('a', {
    ...rest,
    href,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      onClick?.(event);
    },
  }, children),
}));

const pictureAccount = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: 'https://lh3.googleusercontent.com/a/ada=s96-c',
};
const signOut = async () => undefined;

let views: Awaited<ReturnType<typeof mount>>[] = [];

async function open(account: Parameters<typeof AccountMenu>[0]['account']) {
  const view = await mount(createElement(AccountMenu, { account, signOut }));
  views.push(view);
  return view;
}

async function key(target: Element, name: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });
}

const trigger = (container: ParentNode) => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
const menu = (container: ParentNode) => container.querySelector<HTMLElement>('[role="menu"]');
const items = (container: ParentNode) => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];

beforeEach(() => {
  nextMock.path = '/';
  nextMock.phone = false;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: nextMock.phone,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
});

afterEach(async () => {
  for (const view of views) await view.unmount();
  views = [];
  document.body.innerHTML = '';
});

describe('account details', () => {
  it.each([
    'https://lh3.googleusercontent.com/a/ada=s96-c',
    'https://googleusercontent.com/a/ada',
    'https://lh3.googleusercontent.com:443/a/ada',
  ])('accepts the Google picture %j', (image) => {
    expect(avatarUrl(image)).toBe(new URL(image).href);
  });

  it.each([
    '',
    null,
    undefined,
    'not a url',
    'http://lh3.googleusercontent.com/a/ada',
    'javascript:alert(1)',
    'data:image/png;base64,abc',
    '//lh3.googleusercontent.com/a/ada',
    'https://googleusercontent.com.evil.example/a.png',
    'https://evilgoogleusercontent.com/a.png',
    'https://lh3.googleusercontent.com@evil.example/a.png',
    'https://user:pass@lh3.googleusercontent.com/a.png',
    'https://lh3.googleusercontent.com:8443/a.png',
    'https://lh3.googleusercontent.com./a.png',
  ])('refuses the picture URL %j', (image) => {
    expect(avatarUrl(image)).toBeNull();
  });

  it('uses the name, then the email, then the neutral label', () => {
    expect(accountName(pictureAccount)).toBe('Ada Lovelace');
    expect(accountName({ name: '   ', email: ' ada@example.com ', image: null })).toBe('ada@example.com');
    expect(accountName({ name: '', email: '', image: null })).toBe(ACCOUNT_UNKNOWN);
    expect(accountName(null)).toBe(ACCOUNT_UNKNOWN);
    expect(accountEmail(null)).toBe('');
    expect(accountEmail(pictureAccount)).toBe('ada@example.com');
  });

  it('takes one or two initials from the words of a name', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('  grace   brewster hopper ')).toBe('GH');
    expect(initials('Ada')).toBe('A');
    expect(initials('owner@example.com')).toBe('O');
    expect(initials('Änne Özdemir')).toBe('ÄÖ');
    expect(initials('   ')).toBe('');
  });
});

describe('the sidebar account row', () => {
  it('shows the profile picture with no referrer and the name over the email', async () => {
    const { container } = await open(pictureAccount);
    const button = trigger(container);
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Account: Ada Lovelace');
    expect(button.textContent).toContain('Ada Lovelace');
    expect(button.textContent).toContain('ada@example.com');

    const image = button.querySelector('img')!;
    expect(image.getAttribute('src')).toBe(pictureAccount.image);
    expect(image.getAttribute('alt')).toBe('');
    expect(image.getAttribute('width')).toBe('28');
    expect(image.getAttribute('height')).toBe('28');
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('shows initials when the picture is missing or refused', async () => {
    for (const image of [null, 'http://lh3.googleusercontent.com/a/ada', 'https://evil.example/ada']) {
      const { container } = await open({ ...pictureAccount, image });
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('.account-avatar')?.textContent).toBe('AL');
      document.body.innerHTML = '';
    }
  });

  it('falls back to initials when the picture fails to load after hydration', async () => {
    const { container } = await open(pictureAccount);
    const image = container.querySelector('img')!;
    await act(async () => {
      image.dispatchEvent(new Event('error', { bubbles: true }));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.account-avatar')?.textContent).toBe('AL');
  });

  it('falls back when the picture failed before hydration, without an error event', async () => {
    const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    const naturalWidth = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 0 });
    try {
      const { container } = await open(pictureAccount);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('.account-avatar')?.textContent).toBe('AL');
    } finally {
      if (complete) Object.defineProperty(HTMLImageElement.prototype, 'complete', complete);
      if (naturalWidth) Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', naturalWidth);
    }
  });

  it('uses the email as the name when the name is missing', async () => {
    const { container } = await open({ name: '', email: 'ada@example.com', image: null });
    const button = trigger(container);
    expect(button.getAttribute('aria-label')).toBe('Account: ada@example.com');
    expect(button.querySelector('.who strong')?.textContent).toBe('ada@example.com');
    expect(button.querySelector('.who span')).toBeNull();
    expect(container.querySelector('.account-avatar')?.textContent).toBe('A');
  });

  it('shows a neutral Signed in row when there is no session to name', async () => {
    const { container } = await open(null);
    const button = trigger(container);
    expect(button.getAttribute('aria-label')).toBe(`Account: ${ACCOUNT_UNKNOWN}`);
    expect(button.textContent).toContain(ACCOUNT_UNKNOWN);
    expect(button.querySelector('img')).toBeNull();
    expect(button.querySelector('.account-avatar .icon')).not.toBeNull();
    expect(button.querySelector('.who span')).toBeNull();

    await click(button);
    expect(menu(container)?.querySelector('.account-menu-head')?.textContent).toBe(ACCOUNT_UNKNOWN);
  });
});

describe('the account menu', () => {
  it('opens with correct menu semantics and focuses the first item', async () => {
    const { container } = await open(pictureAccount);
    const button = trigger(container);
    await click(button);
    const opened = menu(container)!;
    expect(opened).not.toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(opened.id);
    expect(opened.getAttribute('aria-labelledby')).toBe(button.id);
    expect(opened.querySelector('.account-menu-head')?.textContent).toBe('Ada Lovelaceada@example.com');
    expect(items(container).map((item) => item.textContent)).toEqual(['Settings', 'Sign out']);
    expect(items(container).map((item) => item.getAttribute('role'))).toEqual(['menuitem', 'menuitem']);
    expect(document.activeElement).toBe(items(container)[0]);
  });

  it('moves through items with the arrow keys, Home and End', async () => {
    const { container } = await open(pictureAccount);
    await click(trigger(container));
    const [settings, signOutItem] = items(container);
    expect(document.activeElement).toBe(settings);

    await key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(signOutItem);
    await key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(settings);
    await key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(signOutItem);
    await key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(settings);
    await key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(signOutItem);
  });

  it('opens from the keyboard on ArrowDown or ArrowUp and closes on Escape, returning focus', async () => {
    const { container } = await open(pictureAccount);
    const button = trigger(container);
    button.focus();
    await key(button, 'ArrowDown');
    expect(menu(container)).not.toBeNull();
    expect(document.activeElement).toBe(items(container)[0]);

    await key(items(container)[0]!, 'Escape');
    expect(menu(container)).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);

    button.focus();
    await key(button, 'ArrowUp');
    expect(document.activeElement).toBe(items(container)[items(container).length - 1]);
  });

  it('closes on an outside click without moving focus to the trigger', async () => {
    const { container } = await open(pictureAccount);
    const button = trigger(container);
    await click(button);
    expect(menu(container)).not.toBeNull();

    const outside = document.createElement('button');
    document.body.append(outside);
    await act(async () => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(menu(container)).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(button);
  });

  it('closes when the route changes', async () => {
    const view = await open(pictureAccount);
    await click(trigger(view.container));
    expect(menu(view.container)).not.toBeNull();

    nextMock.path = '/settings';
    await view.rerender(createElement(AccountMenu, { account: pictureAccount, signOut }));
    expect(menu(view.container)).toBeNull();
    expect(trigger(view.container).getAttribute('aria-expanded')).toBe('false');
  });

  it('closes when its Settings link is followed', async () => {
    const view = await open(pictureAccount);
    await click(trigger(view.container));
    await click(items(view.container)[0]!);
    expect(menu(view.container)).toBeNull();
  });

  it('submits Sign out through the given action', async () => {
    const action = vi.fn(async () => undefined);
    const view = await mount(createElement(AccountMenu, { account: pictureAccount, signOut: action }));
    views.push(view);
    await click(trigger(view.container));
    const signOutItem = items(view.container).find((item) => item.textContent === 'Sign out')!;
    expect(signOutItem.getAttribute('type')).toBe('submit');
    const form = signOutItem.closest('form')!;
    await submit(form);
    expect(action).toHaveBeenCalledOnce();
  });

  it('adds Trash to the menu only on phones', async () => {
    nextMock.phone = true;
    const { container } = await open(pictureAccount);
    await click(trigger(container));
    expect(items(container).map((item) => item.textContent)).toEqual(['Settings', 'Trash', 'Sign out']);
    expect(items(container)[1]!.getAttribute('href')).toBe('/trash');
  });
});
