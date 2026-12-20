// @vitest-environment jsdom
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CYCLE_PAUSE, FINAL_STEP, ReplyLoop } from '@/app/(site)/[locale]/reply-loop';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const siteFolder = resolve(__dirname, '../app/(site)/[locale]');

let root: Root | undefined;
let host: HTMLElement;
let observerCallback: IntersectionObserverCallback | undefined;

function stubMotion(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({
      matches: reduced,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      observerCallback = callback;
    }
    observe() {}
    disconnect() {}
    unobserve() {}
    takeRecords() { return []; }
    root = null;
    rootMargin = '';
    thresholds = [0.6];
  });
}

function intersect(isIntersecting: boolean) {
  observerCallback?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
}

async function mount() {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(createElement(ReplyLoop, { locale: 'en' })));
}

const step = () => host.querySelector('figure.lp-loop')?.getAttribute('data-step');

beforeEach(() => {
  observerCallback = undefined;
  vi.useFakeTimers();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the reply loop', () => {
  it('loops with a pause on the finished picture and restarts when it comes back into view', async () => {
    stubMotion(false);
    await mount();
    expect(step()).toBe('0');
    await act(async () => { intersect(true); });
    await act(async () => { vi.advanceTimersByTime(3050); });
    expect(step()).toBe(String(FINAL_STEP));
    // It stays on the final frame for the pause, then starts over.
    await act(async () => { vi.advanceTimersByTime(CYCLE_PAUSE - 100); });
    expect(step()).toBe(String(FINAL_STEP));
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(step()).not.toBe(String(FINAL_STEP));
    await act(async () => { vi.advanceTimersByTime(3050); });
    expect(step()).toBe(String(FINAL_STEP));
    // Leaving the viewport stops the loop and holds the first frame.
    await act(async () => { intersect(false); });
    expect(step()).toBe('0');
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(step()).toBe('0');
  });

  it('shows the final frame with nothing to replay under reduced motion', async () => {
    stubMotion(true);
    await mount();
    expect(step()).toBe(String(FINAL_STEP));
    expect(host.querySelector('button')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(step()).toBe(String(FINAL_STEP));
  });
});

describe('the site motion rules', () => {
  const css = readFileSync(resolve(siteFolder, 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('declares every animation inside the no-preference block and turns motion off under reduce', () => {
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
        if (/^animation(?:-name)?\s*:/.test(declaration) && !declaration.startsWith('animation: none')) {
          const inNoPreference = stack.some((prelude) => prelude.startsWith('@media') && prelude.includes('prefers-reduced-motion: no-preference'));
          if (!inNoPreference) outside.push(declaration);
        }
      } else {
        buffer += ch;
      }
    }
    expect(outside, 'animation declarations must sit inside @media (prefers-reduced-motion: no-preference)').toEqual([]);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.site \*, \.site \*::before, \.site \*::after \{[^}]*transition: none !important;[^}]*animation: none !important;[^}]*\}/);
    for (const name of ['lp-autofill-type', 'lp-autofill-source', 'lp-autofill-caret', 'lp-board-move', 'lp-board-count-from', 'lp-board-count-to']) {
      expect(css).toContain(`@keyframes ${name}`);
    }
  });

  it('builds the hero from web/components and imports none of the deleted site demo files', () => {
    const hero = readFileSync(resolve(siteFolder, 'hero-home-client.tsx'), 'utf8');
    const fixtures = readFileSync(resolve(siteFolder, 'hero-fixtures.ts'), 'utf8');
    const page = readFileSync(resolve(siteFolder, 'page.tsx'), 'utf8');
    expect(hero).toMatch(/from '@\/components\/reply-list'/);
    expect(hero).toMatch(/from '@\/components\/today-schedule'/);
    expect(hero).toMatch(/from '@\/components\/notice'/);
    expect(page).toMatch(/from '\.\/hero-home'/);
    for (const source of [hero, fixtures, page]) {
      expect(source).not.toMatch(/from ['"]\.\/(?:demo|demo-app|demo-parts)['"]/);
    }
    // The hero file itself only reaches the real components and its fixture data.
    const imports = [...hero.matchAll(/from ['"]([^'"]+)['"]/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual([
      './hero-fixtures',
      '@/components/demo-link-guard',
      '@/components/notice',
      '@/components/reply-list',
      '@/components/today-schedule',
      '@/lib/bulk',
      '@/lib/waitlist',
      '@shared/types',
      'react',
    ]);
  });

  it('leaves no file importing the deleted demo components', () => {
    for (const name of ['demo-app.tsx', 'demo.ts', 'demo-parts.tsx', 'demo']) {
      expect(existsSync(resolve(siteFolder, name)), name).toBe(false);
    }
    for (const name of readdirSync(siteFolder).filter((file) => /\.(?:ts|tsx)$/.test(file))) {
      const source = readFileSync(resolve(siteFolder, name), 'utf8');
      expect(source, name).not.toMatch(/from ['"][^'"]*\/(?:demo|demo-app|demo-parts)['"]/);
    }
  });
});
