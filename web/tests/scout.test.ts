// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScoutFrame } from '@/components/scout-frame';
import { scoutOrigin } from '@/lib/scout';
import { buttons, click, mount } from './fixtures/dom';

const SCOUT = 'https://scout.example.ts.net:8445';

describe('the Scout address', () => {
  it.each([
    [SCOUT, SCOUT], [`${SCOUT}/`, SCOUT], ['', null], ['http://scout.example.ts.net', null], ['http://127.0.0.1:8764', null],
    ['https://me:pw@scout.example', null], ['https://scout.example/path', null], ['https://scout.example/?a=1', null], ['javascript:alert(1)', null],
  ])('reads %s as %s', (url, origin) => {
    expect(scoutOrigin({ SCOUT_URL: url })).toBe(origin);
  });

  it('is off without a setting, in the demo and on the landing-only site', () => {
    expect(scoutOrigin({})).toBeNull();
    expect(scoutOrigin({ SCOUT_URL: SCOUT, JOBFILL_DEMO: '1' })).toBeNull();
    expect(scoutOrigin({ SCOUT_URL: SCOUT, SITE_LANDING_ONLY: '1' })).toBeNull();
  });
});

describe('the Scout page', () => {
  let view: Awaited<ReturnType<typeof mount>>;
  const frame = () => view.container.querySelector('iframe');
  const says = (data: unknown, origin = SCOUT, source: MessageEventSource | null = frame()!.contentWindow) =>
    act(async () => { dispatchEvent(new MessageEvent('message', { data, origin, source })); });
  const later = () => act(async () => { vi.advanceTimersByTime(10_000); });

  beforeEach(async () => {
    vi.useFakeTimers();
    view = await mount(createElement(ScoutFrame, { origin: SCOUT }));
  });
  afterEach(async () => {
    await view.unmount();
    view.container.remove();
    vi.useRealTimers();
  });

  it('shows Scout once it reports itself, and keeps it', async () => {
    expect(frame()!.src).toBe(`${SCOUT}/`);
    expect(frame()!.dataset.ready).toBe('false');
    await says('scout:ready');
    await later();
    expect(frame()!.dataset.ready).toBe('true');
    expect(view.container.querySelector('[role=status], [role=alert]')).toBeNull();
  });

  it('loads the workspace from Scout and retries the same live address', async () => {
    await view.rerender(createElement(ScoutFrame, { origin: SCOUT, view: 'flow' }));
    expect(frame()!.src).toBe(`${SCOUT}/workspace`);
    expect(frame()!.title).toBe('Scout v2');
    await later();
    expect(view.container.querySelector('a')!.getAttribute('href')).toBe(`${SCOUT}/workspace`);
    await click(buttons(view.container).find((button) => button.textContent === 'Try again')!);
    expect(frame()!.src).toBe(`${SCOUT}/workspace`);
    await says('scout:ready');
    expect(frame()!.dataset.ready).toBe('true');
  });

  it('names the accent to Scout on each page it opens, and only to that site', async () => {
    const post = vi.spyOn(frame()!.contentWindow!, 'postMessage').mockImplementation(() => {});
    document.documentElement.dataset.accent = 'orchid';
    await says('scout:ready', 'https://other.example');
    expect(post).not.toHaveBeenCalled();
    await says('scout:ready');
    document.documentElement.dataset.accent = 'rose';
    await says('scout:ready');
    expect(post.mock.calls).toEqual([['izipply:accent:orchid', SCOUT], ['izipply:accent:rose', SCOUT]]);
    delete document.documentElement.dataset.accent;
  });

  it('believes only the framed site itself', async () => {
    await says('scout:ready', 'https://other.example');
    await says('scout:ready', SCOUT, window);
    await says('hello');
    await later();
    expect(frame()).toBeNull();
    expect(view.container.querySelector('[role=alert]')!.textContent).toBe('Scout didn’t answer.');
  });

  it('says what to check when nothing answers, and tries again', async () => {
    await later();
    expect(view.container.querySelector('a')!.getAttribute('href')).toBe(SCOUT);
    await click(buttons(view.container).find((button) => button.textContent === 'Try again')!);
    expect(frame()!.src).toBe(`${SCOUT}/`);
    await says('scout:ready');
    await later();
    expect(frame()!.dataset.ready).toBe('true');
  });
});
