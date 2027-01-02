// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Nav } from '@/components/nav';
import { SIDEBAR_COOKIE } from '@/lib/sidebar';
import { click, mount } from './fixtures/dom';

const nextMock = vi.hoisted(() => ({ path: '/' }));

vi.mock('next/navigation', () => ({ usePathname: () => nextMock.path }));
vi.mock('next/link', () => ({
  default: ({ href, onNavigate, children, ...rest }: {
    href: string;
    onNavigate?: (event: { preventDefault: () => void }) => void;
    children: React.ReactNode;
  } & Record<string, unknown>) => createElement('a', {
    ...rest,
    href,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        event.preventDefault();
        return;
      }
      onNavigate?.({ preventDefault: () => event.preventDefault() });
      event.preventDefault();
    },
  }, children),
}));

const views: Awaited<ReturnType<typeof mount>>[] = [];

async function open() {
  const view = await mount(createElement(Nav, { waiting: 2 }));
  views.push(view);
  return view;
}

const link = (container: ParentNode, href: string) => container.querySelector<HTMLAnchorElement>(`.sidebar a[href="${href}"]`)!;
const navLink = (container: ParentNode, href: string) => container.querySelector<HTMLAnchorElement>(`.sidebar nav a[href="${href}"]`)!;
const pendingLinks = (container: ParentNode) => [...container.querySelectorAll('.sidebar a[data-pending]')].map((a) => a.getAttribute('href'));
const progress = (container: ParentNode) => container.querySelector('.nav-progress')!;

beforeEach(() => {
  nextMock.path = '/';
});

afterEach(async () => {
  for (const view of views) await view.unmount();
  views.length = 0;
  document.body.innerHTML = '';
});

describe('the Scout link', () => {
  it('shows only on a server that knows a Scout address', async () => {
    const { container, rerender } = await open();
    expect(navLink(container, '/desk')).toBeNull();
    nextMock.path = '/desk';
    await rerender(createElement(Nav, { waiting: 2, desk: true }));
    expect(navLink(container, '/desk').getAttribute('aria-current')).toBe('page');
  });

  it('places Scout v2 directly below Scout in the configured owner sidebar', async () => {
    const { container, rerender } = await open();
    expect(navLink(container, '/desk/v2')).toBeNull();
    nextMock.path = '/desk/v2';
    await rerender(createElement(Nav, { waiting: 2, desk: true }));
    const first = navLink(container, '/desk');
    const flow = navLink(container, '/desk/v2');
    expect(first.nextElementSibling).toBe(flow);
    expect(first.getAttribute('aria-current')).toBeNull();
    expect(flow.textContent).toBe('Scout v2');
    expect(flow.getAttribute('aria-current')).toBe('page');
  });
});

describe('navigation pending feedback', () => {
  it('marks the clicked link and shows the top bar immediately, then clears when the path arrives', async () => {
    const { container, rerender } = await open();
    expect(pendingLinks(container)).toEqual([]);
    expect(progress(container).hasAttribute('data-pending')).toBe(false);

    await click(navLink(container, '/board'));
    expect(pendingLinks(container)).toEqual(['/board']);
    expect(progress(container).hasAttribute('data-pending')).toBe(true);
    expect(navLink(container, '/').getAttribute('aria-current')).toBe('page');

    nextMock.path = '/board';
    await rerender(createElement(Nav, { waiting: 2 }));
    expect(pendingLinks(container)).toEqual([]);
    expect(progress(container).hasAttribute('data-pending')).toBe(false);
    expect(navLink(container, '/board').getAttribute('aria-current')).toBe('page');
  });

  it('keeps other links clickable while a transition is pending and moves the indicator to the newest click', async () => {
    const { container } = await open();
    await click(navLink(container, '/board'));
    expect(pendingLinks(container)).toEqual(['/board']);

    const analytics = navLink(container, '/analytics');
    expect(analytics.getAttribute('aria-disabled')).toBeNull();
    await click(analytics);
    expect(pendingLinks(container)).toEqual(['/analytics']);
  });

  it('does not mark modified clicks or a click on the current route', async () => {
    const { container } = await open();
    await click(navLink(container, '/analytics'), { ctrlKey: true });
    expect(pendingLinks(container)).toEqual([]);

    await click(navLink(container, '/'));
    expect(pendingLinks(container)).toEqual([]);
    expect(progress(container).hasAttribute('data-pending')).toBe(false);
  });

  it('marks the Trash link like the main navigation links', async () => {
    const { container } = await open();
    await click(link(container, '/trash'));
    expect(pendingLinks(container)).toEqual(['/trash']);
    expect(link(container, '/trash').classList.contains('sidebar-trash')).toBe(true);
  });
});

describe('folding the sidebar', () => {
  const press = async (target: EventTarget, init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    await act(async () => { target.dispatchEvent(event); });
    return event;
  };
  const rail = (container: ParentNode) => container.querySelector('.sidebar')!.hasAttribute('data-rail');

  it('is remembered for the next page the server draws, and only once the owner has folded it', async () => {
    document.cookie = `${SIDEBAR_COOKIE}=; path=/; max-age=0`;
    const { container } = await open();
    expect(rail(container)).toBe(false);
    expect(document.cookie).not.toContain(SIDEBAR_COOKIE);
    await click(container.querySelector('.sidebar-toggle')!);
    expect(rail(container)).toBe(true);
    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=rail`);
    expect(link(container, '/board').title).toBe('Jobs');
    await click(container.querySelector('.sidebar-toggle')!);
    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=wide`);
  });

  it('answers Ctrl+B and Cmd+B, but leaves the keys to a field being typed in', async () => {
    const { container } = await open();
    expect((await press(document.body, { key: 'b', ctrlKey: true })).defaultPrevented).toBe(true);
    expect(rail(container)).toBe(true);
    await press(document.body, { key: 'b', metaKey: true });
    expect(rail(container)).toBe(false);
    const field = document.body.appendChild(document.createElement('textarea'));
    expect((await press(field, { key: 'b', ctrlKey: true })).defaultPrevented).toBe(false);
    await press(document.body, { key: 'b' });
    expect(rail(container)).toBe(false);
  });
});
