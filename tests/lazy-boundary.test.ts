import { readFileSync } from 'node:fs';
import { act, createElement, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LazyBoundary } from '../src/ui/LazyBoundary';

const originalLocation = window.location;
let root: Root | undefined;
let container: HTMLElement;

async function render(element: ReturnType<typeof createElement>) {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root?.render(element));
  await act(async () => {});
}

async function settle(check: () => void) {
  for (let tries = 0; tries < 100; tries++) {
    try {
      return check();
    } catch {
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
  }
  check();
}

const failed = () => lazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
const button = (label: string) =>
  [...container.querySelectorAll('button')].find((element) => element.textContent === label);
const click = (label: string) => act(async () => {
  const element = button(label);
  if (!element) throw new Error(`no button "${label}"`);
  element.click();
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the update notice and reloads when a lazy import rejects', async () => {
  const reload = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  });
  await render(createElement(LazyBoundary, null, createElement(failed())));
  await settle(() => expect(container.textContent).toContain('This part of izipply was updated. Reload to continue.'));
  expect(button('Close')).toBeUndefined();
  await click('Reload');
  expect(reload).toHaveBeenCalledTimes(1);
});

it('offers Close for a lazy view inside an open drawer', async () => {
  const close = vi.fn();
  await render(createElement(LazyBoundary, { onClose: close, children: createElement(failed()) }));
  await settle(() => expect(container.textContent).toContain('This part of izipply was updated. Reload to continue.'));
  await click('Close');
  expect(close).toHaveBeenCalledTimes(1);
});

it('renders a dismissible drawer overlay when a lazy drawer import rejects', async () => {
  const close = vi.fn();
  await render(createElement(LazyBoundary, { drawer: true, onClose: close, children: createElement(failed()) }));
  await settle(() => expect(container.querySelector('[role="dialog"][aria-label="Updated"]')).not.toBeNull());
  await click('Close');
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await act(async () => {
    container.querySelector('.scrim')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  expect(close).toHaveBeenCalledTimes(3);
});

it('wraps every lazy site in LazyBoundary', () => {
  for (const file of [
    'src/entrypoints/dashboard/App.tsx',
    'src/entrypoints/dashboard/Applications.tsx',
    'src/entrypoints/dashboard/AppDrawer.tsx',
    'src/entrypoints/sidepanel/SidePanel.tsx',
  ]) {
    const source = readFileSync(file, 'utf8');
    expect(source, file).toContain("from '@/ui/LazyBoundary'");
    expect(source, file).toContain('<LazyBoundary');
    expect(source, file).not.toMatch(/\bSuspense\b/);
  }
});
