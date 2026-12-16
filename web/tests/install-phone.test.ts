// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallPhone } from '@/components/install-phone';
import { click, mount } from './fixtures/dom';

let mounted: Awaited<ReturnType<typeof mount>>[] = [];

function setMatchMedia(matches: boolean) {
  const query = {
    matches,
    media: '(display-mode: standalone)',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  const matchMedia = vi.fn(() => query);
  Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: matchMedia });
  return { matchMedia, query };
}

function promptEvent(prompt = vi.fn(async () => undefined)) {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) });
  return { event, prompt };
}

const open = async () => {
  const view = await mount(createElement(InstallPhone));
  mounted.push(view);
  return view;
};

beforeEach(() => {
  setMatchMedia(false);
  Object.defineProperty(window.navigator, 'standalone', { value: false, configurable: true });
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  Reflect.deleteProperty(window.navigator, 'standalone');
});

describe('Install on your phone', () => {
  it('shows the Android and iPhone steps, and no button until the browser offers one', async () => {
    const { container } = await open();
    expect(container.querySelector('h2')?.textContent).toBe('Install on your phone');
    expect(container.textContent).toContain('Android:');
    expect(container.textContent).toContain('Install app');
    expect(container.textContent).toContain('iPhone:');
    expect(container.textContent).toContain('Add to Home Screen');
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('offers Install when beforeinstallprompt fires, and calls the prompt once', async () => {
    const { container } = await open();
    const { event, prompt } = promptEvent();
    await act(async () => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    const button = container.querySelector('button')!;
    expect(button.textContent).toBe('Install');
    await click(button);
    expect(prompt).toHaveBeenCalledOnce();
    expect(container.querySelector('button')).toBeNull();
  });

  it('hides the setting after the app is installed', async () => {
    const { container } = await open();
    const { event } = promptEvent();
    await act(async () => { window.dispatchEvent(event); });
    expect(container.querySelector('section')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new Event('appinstalled')); });
    expect(container.querySelector('section')).toBeNull();
  });

  it('hides itself when already running standalone, on Android or iPhone', async () => {
    setMatchMedia(true);
    const fromDisplay = await open();
    expect(fromDisplay.container.querySelector('section')).toBeNull();

    setMatchMedia(false);
    Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });
    const fromIos = await open();
    expect(fromIos.container.querySelector('section')).toBeNull();
  });

  it('removes its install and display-mode listeners when unmounted', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { query } = setMatchMedia(false);
    const { container } = await open();
    await act(async () => { window.dispatchEvent(promptEvent().event); });
    expect(container.querySelector('button')).not.toBeNull();
    await mounted[0]!.unmount();
    mounted = [];
    for (const type of ['beforeinstallprompt', 'appinstalled']) {
      const added = add.mock.calls.filter(([name]) => name === type).map(([, listener]) => listener);
      const removed = remove.mock.calls.filter(([name]) => name === type).map(([, listener]) => listener);
      expect(added.length, type).toBeGreaterThan(0);
      expect(removed, type).toEqual(expect.arrayContaining(added));
    }
    expect(query.removeEventListener).toHaveBeenCalled();
  });
});
