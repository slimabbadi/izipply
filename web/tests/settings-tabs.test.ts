// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsTabs } from '@/components/settings-tabs';
import { SETTINGS_SECTION_TAB, SETTINGS_TABS, initialSettingsTab, settingsTabForSection, settingsTabHref } from '@/lib/settings-tabs';
import { click, mount } from './fixtures/dom';

const css = readFileSync('app/globals.css', 'utf8');
let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const open = async (initialTab: Parameters<typeof SettingsTabs>[0]['initialTab']) => {
  const view = await mount(createElement(SettingsTabs, {
    initialTab,
    panels: [
      { id: 'appearance', content: createElement('p', null, 'Appearance body') },
      { id: 'connection', content: createElement('section', null, createElement('h2', { id: 'devices-h' }, 'Device tokens')) },
    ],
  }));
  mounted.push(view);
  return view;
};

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/settings');
});

describe('Settings link tabs', () => {
  it('stays on the tab opened while a save was running, when the saved page comes back for the old one', async () => {
    window.history.replaceState(null, '', '/settings?tab=connection');
    const { container, rerender } = await open('appearance');
    const panels = (['appearance', 'connection'] as const).map((id) => ({ id, content: id }));
    await rerender(createElement(SettingsTabs, { initialTab: 'sorting', panels }));
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');
  });

  it('opens Appearance by default, selects a tab by its link, and hides the other panel', async () => {
    expect(initialSettingsTab({})).toBe('appearance');
    expect(initialSettingsTab({ tab: 'sorting' })).toBe('sorting');
    expect(initialSettingsTab({ tab: 'not-a-tab' })).toBe('appearance');
    expect(settingsTabHref('data')).toBe('/settings?tab=data');
    window.history.replaceState(null, '', '/settings?tab=appearance');

    const { container } = await open('appearance');
    expect([...container.querySelectorAll('nav a')].map((link) => link.textContent)).toEqual(SETTINGS_TABS.map((tab) => tab.label));
    expect(container.querySelector('#settings-tab-appearance')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(true);

    await click(container.querySelector('#settings-tab-connection')!);
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(true);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/settings?tab=connection');
  });

  it('switches tabs on the client without Next server navigation and leaves modified clicks to the browser', async () => {
    const source = readFileSync('components/settings-tabs.tsx', 'utf8');
    expect(source).not.toMatch(/from 'next\/link'/);
    expect(source).toMatch(/window\.history\.pushState\(null, '', href\)/);
    window.history.replaceState(null, '', '/settings?tab=appearance');
    const { container } = await open('appearance');
    const anchor = container.querySelector<HTMLAnchorElement>('#settings-tab-connection')!;
    const preventedByComponent: boolean[] = [];
    // Catch the click after React has run to keep jsdom from trying to navigate for the unhandled clicks.
    const stopJsdomNavigation = (event: Event) => {
      preventedByComponent.push(event.defaultPrevented);
      event.preventDefault();
    };
    window.addEventListener('click', stopJsdomNavigation);
    try {
      for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...modifiers }));
        expect(window.location.pathname + window.location.search).toBe('/settings?tab=appearance');
        expect(container.querySelector('#settings-tab-appearance')!.getAttribute('aria-current')).toBe('page');
      }
    } finally {
      window.removeEventListener('click', stopJsdomNavigation);
    }
    expect(preventedByComponent).toEqual([false, false, false, false, false]);
  });

  it('restores the earlier tab and a legacy section hash on browser history navigation', async () => {
    window.history.replaceState(null, '', '/settings?tab=appearance');
    const { container } = await open('appearance');
    await click(container.querySelector('#settings-tab-connection')!);
    expect(window.location.pathname + window.location.search).toBe('/settings?tab=connection');
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=appearance');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#settings-tab-appearance')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(true);

    await act(async () => {
      window.history.replaceState(null, '', '/settings#devices-h');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=appearance');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#settings-tab-appearance')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=connection');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);
  });

  it('keeps the Gmail callback on Connection and every old section anchor pointing at its tab', () => {
    expect(initialSettingsTab({ gmail: 'connected' })).toBe('connection');
    expect(initialSettingsTab({ gmail: 'failed', tab: 'sorting' })).toBe('connection');
    expect(initialSettingsTab({ tab: ['connection'] })).toBe('connection');
    expect(Object.keys(SETTINGS_SECTION_TAB).sort()).toEqual([
      'account-h', 'appearance-h', 'calendar-h', 'connect-h', 'csv-h', 'devices-h', 'export-h', 'gmail-h',
      'health-h', 'ignored-h', 'import-h', 'judge-h', 'prolife-h', 'templates-h', 'trash-h',
    ]);
    for (const id of ['devices-h', 'connect-h', 'calendar-h', 'gmail-h', 'prolife-h']) expect(settingsTabForSection(id)).toBe('connection');
    expect(settingsTabForSection('export-h')).toBe('data');
    expect(settingsTabForSection('csv-h')).toBe('data');
    expect(settingsTabForSection('ignored-h')).toBe('data');
    expect(settingsTabForSection('missing')).toBeUndefined();
  });

  it('opens the panel holding a link target, as the extension sidebar link still does', async () => {
    window.history.replaceState(null, '', '/settings#devices-h');
    const { container } = await open('appearance');
    expect(container.querySelector('#settings-tab-connection')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(true);
  });

  it('restores the URL tab when a legacy hash is removed or names no section', async () => {
    window.history.replaceState(null, '', '/settings?tab=appearance#devices-h');
    const { container } = await open('appearance');
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=appearance#constructor');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=appearance#devices-h');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#settings-panel-connection')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/settings?tab=appearance');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#settings-panel-appearance')!.hasAttribute('hidden')).toBe(false);
  });

  it('keeps hidden panels from showing through the grid display rule and fills the tab bar on desktop', () => {
    expect(css).toMatch(/\.settings-panel\s*\{[^}]*display:\s*grid/);
    expect(css).toMatch(/\.settings-panel\[hidden\]\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/\.settings-tab\s*\{[^}]*flex:\s*1 1 auto/);
    expect(css).toMatch(/\.settings-tab\s*\{[^}]*justify-content:\s*center/);
    expect(css).toMatch(/@media \(max-width: 760px\)[\s\S]*\.settings-tabs\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  });
});
