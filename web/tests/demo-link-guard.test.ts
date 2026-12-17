// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoLinkGuard, DEMO_LINK_NOTICE_MS } from '@/components/demo-link-guard';
import { DemoBanner } from '@/lib/demo/banner';
import { mount } from './fixtures/dom';

const web = join(import.meta.dirname, '..');
let mounted: Awaited<ReturnType<typeof mount>> | undefined;

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const textClick = (element: Element, init: MouseEventInit = {}) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  return event;
};

async function dispatch(element: Element, init: MouseEventInit = {}) {
  let event!: MouseEvent;
  await act(async () => {
    event = textClick(element, init);
  });
  return event;
}

const elapse = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('the demo external-link guard', () => {
  it('blocks external http(s) links, names the domain in a polite status and auto-dismisses after 1.8s', async () => {
    mounted = await mount(createElement('div', null,
      createElement('a', { id: 'posting', href: 'https://jobs.nordlicht-software.example/senior-frontend?ref=mail' }, 'Open posting'),
      createElement(DemoLinkGuard),
    ));
    const status = mounted.container.querySelector<HTMLElement>('[role="status"][aria-atomic="true"]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(status.textContent).toBe('');

    const event = await dispatch(mounted.container.querySelector('#posting')!, { clientX: 120, clientY: 80 });
    expect(event.defaultPrevented).toBe(true);
    expect(status.textContent).toContain('Opened');
    expect(status.textContent).toContain('jobs.nordlicht-software.example');
    expect(status.textContent).toContain('(demo)');
    const pill = status.querySelector<HTMLElement>('[data-placement="pointer"]')!;
    expect(pill.style.left).toBe('132px');
    expect(pill.style.top).toBe('94px');

    await elapse(DEMO_LINK_NOTICE_MS - 1);
    expect(status.textContent).toContain('jobs.nordlicht-software.example');
    await elapse(1);
    expect(status.textContent).toBe('');
  });

  it('replaces the pill and restarts the timer when another external link is clicked', async () => {
    mounted = await mount(createElement('div', null,
      createElement('a', { id: 'one', href: 'https://one.example/jobs' }, 'One'),
      createElement('a', { id: 'two', href: 'https://two.example/jobs' }, 'Two'),
      createElement(DemoLinkGuard),
    ));
    const status = mounted.container.querySelector<HTMLElement>('[role="status"]')!;
    await dispatch(mounted.container.querySelector('#one')!);
    await elapse(1200);
    await dispatch(mounted.container.querySelector('#two')!);
    expect(status.textContent).toContain('two.example');
    expect(status.textContent).not.toContain('one.example');
    await elapse(1200);
    expect(status.textContent).toContain('two.example');
    await elapse(DEMO_LINK_NOTICE_MS - 1200);
    expect(status.textContent).toBe('');
  });

  it('keeps internal routes, non-http links, opt-outs, modified clicks and downloads working', async () => {
    mounted = await mount(createElement('div', null,
      createElement('a', { id: 'internal', href: `${window.location.origin}/jobs/1` }, 'Job'),
      createElement('a', { id: 'mail', href: 'mailto:someone@example.com' }, 'Mail'),
      createElement('a', { id: 'allowed', href: 'https://izipply.com', 'data-allow-external': true }, 'Back'),
      createElement('a', { id: 'download', href: 'https://files.example/report.pdf', download: true }, 'PDF'),
      createElement('a', { id: 'external', href: 'https://jobs.example/posting' }, 'Posting'),
      createElement(DemoLinkGuard),
    ));
    const status = mounted.container.querySelector<HTMLElement>('[role="status"]')!;
    for (const id of ['internal', 'mail', 'allowed', 'download']) {
      const event = await dispatch(mounted.container.querySelector(`#${id}`)!);
      expect(event.defaultPrevented, id).toBe(false);
    }
    expect(status.textContent).toBe('');

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const event = await dispatch(mounted.container.querySelector('#external')!, init);
      expect(event.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(status.textContent).toBe('');
  });

  it('intercepts a click on an element nested inside an external link and accepts keyboard activation', async () => {
    mounted = await mount(createElement('div', null,
      createElement('a', { id: 'external', href: 'https://www.example.com/about' }, createElement('span', { id: 'label' }, 'About')),
      createElement(DemoLinkGuard),
    ));
    const status = mounted.container.querySelector<HTMLElement>('[role="status"]')!;
    const event = await dispatch(mounted.container.querySelector('#label')!, { clientX: 30, clientY: 40 });
    expect(event.defaultPrevented).toBe(true);
    expect(status.textContent).toContain('example.com');
    expect(status.textContent).not.toContain('www.example.com');

    // A keyboard-activated click has no coordinates and lands in the top-right corner.
    await elapse(DEMO_LINK_NOTICE_MS);
    const keyboard = await dispatch(mounted.container.querySelector('#external')!, { detail: 0 });
    expect(keyboard.defaultPrevented).toBe(true);
    expect(status.querySelector('[data-placement="corner"]')).not.toBeNull();
  });

  it('only guards links inside its scope, so surrounding site CTAs are untouched', async () => {
    function Scoped() {
      const scope = useRef<HTMLDivElement>(null);
      return createElement('div', null,
        createElement('a', { id: 'outside', href: 'https://github.com/slimabbadi/izipply' }, 'GitHub'),
        createElement('div', { ref: scope, id: 'inside' },
          createElement('a', { id: 'inside-link', href: 'https://mail.google.com/mail/' }, 'Gmail'),
          createElement(DemoLinkGuard, { scope }),
        ),
      );
    }
    mounted = await mount(createElement(Scoped));
    const status = mounted.container.querySelector<HTMLElement>('[role="status"]')!;
    const outside = await dispatch(mounted.container.querySelector('#outside')!);
    expect(outside.defaultPrevented).toBe(false);
    expect(status.textContent).toBe('');

    const inside = await dispatch(mounted.container.querySelector('#inside-link')!);
    expect(inside.defaultPrevented).toBe(true);
    expect(status.textContent).toContain('mail.google.com');
  });

  it('lets the demo banner link back to izipply.com leave the demo', async () => {
    mounted = await mount(createElement('div', null, createElement(DemoBanner), createElement(DemoLinkGuard)));
    const back = mounted.container.querySelector<HTMLAnchorElement>('aside a[href="https://izipply.com"]')!;
    expect(back.hasAttribute('data-allow-external')).toBe(true);
    const event = await dispatch(back);
    expect(event.defaultPrevented).toBe(false);
    expect(mounted.container.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('mounts the guard in the app shell only when demo mode is on', () => {
    const layout = readFileSync(join(web, 'app', '(app)', '(shell)', 'layout.tsx'), 'utf8');
    expect(layout).toMatch(/import \{ DemoLinkGuard \} from '@\/components\/demo-link-guard';/);
    expect(layout).toMatch(/\{isDemoMode\(\) && <DemoLinkGuard \/>\}/);
    expect(layout.match(/<DemoLinkGuard\b/g)).toHaveLength(1);
  });

  it('declares its animation only when reduced motion is not requested', () => {
    const css = readFileSync(join(web, 'components', 'demo-link-guard.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const stack: string[] = [];
    let buffer = '';
    const outside: string[] = [];
    for (const ch of css) {
      if (ch === '{') {
        stack.push(buffer.trim());
        buffer = '';
      } else if (ch === '}') {
        stack.pop();
        buffer = '';
      } else if (ch === ';') {
        const declaration = buffer.trim();
        buffer = '';
        if (/^animation(?:-name)?\s*:/.test(declaration)) {
          const inNoPreference = stack.some((prelude) => prelude.startsWith('@media') && prelude.includes('prefers-reduced-motion: no-preference'));
          if (!inNoPreference) outside.push(declaration);
        }
      } else {
        buffer += ch;
      }
    }
    expect(outside).toEqual([]);
  });
});
