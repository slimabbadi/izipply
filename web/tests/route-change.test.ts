// @vitest-environment jsdom
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

import { NoticeProvider, useNotice } from '@/components/notice';
import { RouteChange } from '@/components/route-change';
import { click, mount } from './fixtures/dom';

function Trigger({ failed }: { failed?: boolean }) {
  const show = useNotice();
  return createElement('button', { type: 'button', id: 'go', onClick: () => show('Saved.', () => undefined, { failed }) }, 'go');
}

const page = (failed?: boolean) => createElement(NoticeProvider, null,
  createElement(RouteChange),
  createElement(Trigger, { failed }),
  createElement('main', { id: 'main', tabIndex: -1 }));

beforeEach(() => {
  route.path = '/';
  document.body.replaceChildren();
});

describe('a new page inside the app', () => {
  it('drops the last page’s Undo and takes a keyboard that lost its place', async () => {
    const view = await mount(page());
    await click(view.container.querySelector('#go')!);
    expect(view.container.querySelector('.toast')).not.toBeNull();
    route.path = '/board';
    await view.rerender(page());
    expect(view.container.querySelector('.toast')).toBeNull();
    expect(document.activeElement?.id).toBe('main');
    await view.unmount();
  });

  it('keeps a failure up, and leaves focus that is still somewhere', async () => {
    const view = await mount(page(true));
    const go = view.container.querySelector<HTMLElement>('#go')!;
    go.focus();
    await click(go);
    route.path = '/board';
    await view.rerender(page(true));
    expect(view.container.querySelector('.toast')).not.toBeNull();
    expect(document.activeElement).toBe(go);
    await view.unmount();
  });
});
