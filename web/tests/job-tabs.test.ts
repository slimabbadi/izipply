// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobTabs } from '@/components/job-tabs';
import { JOB_SECTION_TAB, JOB_TABS, initialJobTab, jobTabForSection, jobTabHref, parseJobTab } from '@/lib/job-tabs';
import { click, mount, type } from './fixtures/dom';

const css = readFileSync('app/globals.css', 'utf8');
const detailCss = readFileSync('components/job-detail.module.css', 'utf8');
const scroll = vi.fn(function (this: Element) {
  scrolled.push(this.id);
});
let scrolled: string[] = [];
let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const panels = () => [
  { id: 'timeline' as const, content: createElement('div', null, createElement('p', { id: 'timeline' }, 'Timeline body'), createElement('p', { id: 'schedule' }, 'Schedule body')) },
  { id: 'details' as const, content: createElement('div', null, createElement('p', { id: 'details' }, 'Details body'), createElement('p', { id: 'company' }, 'Company body')) },
  { id: 'posting' as const, content: createElement('div', null, createElement('textarea', { 'aria-label': 'Draft' }), createElement('p', { id: 'posting' }, 'Posting body'), createElement('p', { id: 'requirements' }, 'Requirements body'), createElement('p', { id: 'fit' }, 'Fit body')) },
  { id: 'prep' as const, content: createElement('div', null, createElement('p', { id: 'prep' }, 'Prep body'), createElement('p', { id: 'prep-h' }, 'Prep heading')) },
];

const open = async (initialTab: Parameters<typeof JobTabs>[0]['initialTab'], query = '') => {
  const view = await mount(createElement(JobTabs, { jobId: 'job-1', initialTab, query, panels: panels() }));
  mounted.push(view);
  return view;
};

beforeEach(() => {
  scrolled = [];
  scroll.mockClear();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true, writable: true });
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/jobs/job-1');
});

describe('job tabs helper', () => {
  it('lists the four tabs and parses only their ids, defaulting to Timeline', () => {
    expect(JOB_TABS).toEqual([
      { id: 'timeline', label: 'Timeline' },
      { id: 'details', label: 'Details' },
      { id: 'posting', label: 'Posting & fit' },
      { id: 'prep', label: 'Interview prep' },
    ]);
    expect(parseJobTab('details')).toBe('details');
    expect(parseJobTab('posting')).toBe('posting');
    for (const bad of [undefined, null, '', ' ', 'Timeline', 'nope', 'constructor', '__proto__', 1, {}]) {
      expect(parseJobTab(bad), JSON.stringify(bad)).toBeUndefined();
    }
    expect(initialJobTab({})).toBe('timeline');
    expect(initialJobTab({ tab: '' })).toBe('timeline');
    expect(initialJobTab({ tab: 'prep' })).toBe('prep');
    expect(initialJobTab({ tab: ['posting', 'details'] })).toBe('posting');
    expect(initialJobTab({ tab: ['nope', 'details'] })).toBe('timeline');
  });

  it('maps old section anchors to their tab and rejects unknown or prototype keys', () => {
    for (const id of ['timeline', 'history-h', 'schedule', 'schedule-h']) expect(jobTabForSection(id), id).toBe('timeline');
    for (const id of ['details', 'details-h', 'company']) expect(jobTabForSection(id), id).toBe('details');
    for (const id of ['posting', 'requirements', 'fit']) expect(jobTabForSection(id), id).toBe('posting');
    for (const id of ['prep', 'prep-h', 'prep-posting-h', 'prep-interviews-h', 'prep-notes-h', 'prep-message-h']) {
      expect(jobTabForSection(id), id).toBe('prep');
    }
    for (const id of ['missing', '', 'constructor', '__proto__', 'toString']) {
      expect(jobTabForSection(id), id).toBeUndefined();
    }
    expect(Object.keys(JOB_SECTION_TAB).sort()).toEqual([
      'company', 'details', 'details-h', 'fit', 'history-h', 'posting', 'prep', 'prep-h', 'prep-interviews-h',
      'prep-message-h', 'prep-notes-h', 'prep-posting-h', 'requirements', 'schedule', 'schedule-h', 'timeline',
    ]);
  });

  it('builds hrefs with the tab first and keeps other query parameters', () => {
    expect(jobTabHref('job-1', 'details')).toBe('/jobs/job-1?tab=details');
    expect(jobTabHref('job-1', 'posting', 'tab=timeline&history-q=Offer')).toBe('/jobs/job-1?tab=posting&history-q=Offer');
    expect(jobTabHref('job 1', 'prep', '?history-sort=x')).toBe('/jobs/job%201?tab=prep&history-sort=x');
  });
});

describe('JobTabs link tabs', () => {
  it('stays on the tab opened while a save was running, when the saved page comes back for the old one', async () => {
    window.history.replaceState(null, '', '/jobs/job-1?tab=prep');
    const { container, rerender } = await open('prep', 'tab=prep');
    const link = (name: string) => [...container.querySelectorAll('nav a')].find((one) => one.textContent === name)!;
    await click(link('Timeline'));
    await click(link('Interview prep'));
    await rerender(createElement(JobTabs, { jobId: 'job-1', initialTab: 'timeline', query: 'tab=timeline', panels: panels() }));
    expect(link('Interview prep').getAttribute('aria-current')).toBe('page');
    expect(container.querySelector<HTMLElement>('#job-panel-prep')!.hidden).toBe(false);
  });

  it('opens Timeline by default, switches tabs by their links, hides the other panels and keeps the query', async () => {
    window.history.replaceState(null, '', '/jobs/job-1?history-q=Offer&tab=timeline');
    const { container } = await open('timeline', 'history-q=Offer&tab=timeline');
    const links = [...container.querySelectorAll<HTMLAnchorElement>('nav a')];
    expect(container.querySelector('nav')!.getAttribute('aria-label')).toBe('Job sections');
    expect(links.map((link) => link.textContent)).toEqual(JOB_TABS.map((tab) => tab.label));
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/jobs/job-1?tab=timeline&history-q=Offer',
      '/jobs/job-1?tab=details&history-q=Offer',
      '/jobs/job-1?tab=posting&history-q=Offer',
      '/jobs/job-1?tab=prep&history-q=Offer',
    ]);
    expect(container.querySelector('#job-tab-timeline')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-timeline')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#job-panel-details')!.hasAttribute('hidden')).toBe(true);

    const tabHrefs = Object.fromEntries(JOB_TABS.map((tab) => [tab.id, jobTabHref('job-1', tab.id, 'history-q=Offer')]));
    for (const tab of JOB_TABS) {
      await click(container.querySelector(`#job-tab-${tab.id}`)!);
      expect(container.querySelector(`#job-tab-${tab.id}`)!.getAttribute('aria-current'), tab.id).toBe('page');
      expect(container.querySelector(`#job-panel-${tab.id}`)!.hasAttribute('hidden'), tab.id).toBe(false);
      expect(window.location.pathname + window.location.search + window.location.hash, tab.id).toBe(tabHrefs[tab.id]);
      expect(window.location.href).not.toContain('job-tab-');
      for (const other of JOB_TABS.filter((candidate) => candidate.id !== tab.id)) {
        expect(container.querySelector(`#job-panel-${other.id}`)!.hasAttribute('hidden'), `${tab.id}/${other.id}`).toBe(true);
      }
    }
  });

  it('switches tabs on the client without Next server navigation and leaves modified clicks to the browser', async () => {
    const source = readFileSync('components/job-tabs.tsx', 'utf8');
    expect(source).not.toMatch(/from 'next\/link'/);
    expect(source).toMatch(/window\.history\.pushState\(null, '', href\)/);
    window.history.replaceState(null, '', '/jobs/job-1?tab=timeline');
    const { container } = await open('timeline', 'tab=timeline');
    const anchor = container.querySelector<HTMLAnchorElement>('#job-tab-details')!;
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
        expect(window.location.pathname + window.location.search).toBe('/jobs/job-1?tab=timeline');
        expect(container.querySelector('#job-tab-timeline')!.getAttribute('aria-current')).toBe('page');
      }
    } finally {
      window.removeEventListener('click', stopJsdomNavigation);
    }
    expect(preventedByComponent).toEqual([false, false, false, false, false]);
  });

  it('restores the earlier tab and hash on browser history navigation', async () => {
    window.history.replaceState(null, '', '/jobs/job-1?tab=timeline');
    const { container } = await open('timeline', 'tab=timeline');
    await click(container.querySelector('#job-tab-details')!);
    expect(window.location.pathname + window.location.search).toBe('/jobs/job-1?tab=details');
    expect(container.querySelector('#job-tab-details')!.getAttribute('aria-current')).toBe('page');

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=timeline');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#job-tab-timeline')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-timeline')!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#job-panel-details')!.hasAttribute('hidden')).toBe(true);

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=timeline#requirements');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#job-tab-posting')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-posting')!.hasAttribute('hidden')).toBe(false);
    expect(scrolled).toEqual(['requirements']);

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=details');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('#job-tab-details')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-details')!.hasAttribute('hidden')).toBe(false);
    expect(scrolled).toEqual(['requirements']);
  });

  it('keeps the active tab and the hidden panel drafts when the server re-renders the panels', async () => {
    const view = await open('posting', 'tab=posting');
    const draft = view.container.querySelector<HTMLTextAreaElement>('textarea')!;
    await type(draft, 'Keep this draft');
    await view.rerender(createElement(JobTabs, { jobId: 'job-1', initialTab: 'posting', query: 'tab=posting', panels: panels() }));
    expect(view.container.querySelector('#job-tab-posting')!.getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector('#job-panel-posting')!.hasAttribute('hidden')).toBe(false);
    expect(view.container.querySelector('#job-panel-timeline')!.hasAttribute('hidden')).toBe(true);
    expect(view.container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('Keep this draft');

    // Switching a tab then receiving the same server props does not reset the choice.
    await click(view.container.querySelector('#job-tab-details')!);
    await view.rerender(createElement(JobTabs, { jobId: 'job-1', initialTab: 'posting', query: 'tab=posting', panels: panels() }));
    expect(view.container.querySelector('#job-tab-details')!.getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector('#job-panel-details')!.hasAttribute('hidden')).toBe(false);
  });

  it('falls back to Timeline for an unknown, empty or adversarial tab and an unknown anchor', async () => {
    for (const params of [{}, { tab: '' }, { tab: 'unknown' }, { tab: '__proto__' }, { tab: 'constructor' }]) {
      expect(initialJobTab(params)).toBe('timeline');
    }
    window.history.replaceState(null, '', '/jobs/job-1?tab=unknown#constructor');
    const { container } = await open(initialJobTab({ tab: 'unknown' }), 'tab=unknown');
    expect(container.querySelector('#job-tab-timeline')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-timeline')!.hasAttribute('hidden')).toBe(false);
    expect(scroll).not.toHaveBeenCalled();
  });

  it('opens the tab holding an old section anchor and scrolls to it, including same-tab anchors', async () => {
    window.history.replaceState(null, '', '/jobs/job-1?tab=timeline#requirements');
    const { container } = await open('timeline', 'tab=timeline');
    expect(container.querySelector('#job-tab-posting')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-posting')!.hasAttribute('hidden')).toBe(false);
    expect(scrolled).toEqual(['requirements']);

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=timeline#prep-h');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#job-tab-prep')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-prep')!.hasAttribute('hidden')).toBe(false);
    expect(scrolled).toEqual(['requirements', 'prep-h']);

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=timeline#posting');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=timeline#fit');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#job-tab-posting')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('#job-panel-posting')!.hasAttribute('hidden')).toBe(false);
    expect(scrolled).toEqual(['requirements', 'prep-h', 'posting', 'fit']);
  });

  it('restores the URL tab when a legacy anchor is removed and follows the query on the next navigation', async () => {
    window.history.replaceState(null, '', '/jobs/job-1?tab=details#posting');
    const view = await open('details', 'tab=details');
    expect(view.container.querySelector('#job-panel-posting')!.hasAttribute('hidden')).toBe(false);

    await act(async () => {
      window.history.replaceState(null, '', '/jobs/job-1?tab=details');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(view.container.querySelector('#job-tab-details')!.getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector('#job-panel-details')!.hasAttribute('hidden')).toBe(false);

    // A navigation has set the address by the time the new page shows.
    window.history.replaceState(null, '', '/jobs/job-1?tab=prep');
    await view.rerender(createElement(JobTabs, { jobId: 'job-1', initialTab: 'prep', query: 'tab=prep', panels: panels() }));
    expect(view.container.querySelector('#job-tab-prep')!.getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector('#job-panel-prep')!.hasAttribute('hidden')).toBe(false);
  });

  it('keeps hidden panels from showing through the grid display rule, with four tabs in two phone columns', () => {
    expect(css).toMatch(/\.settings-panel\s*\{[^}]*display:\s*grid/);
    expect(css).toMatch(/\.settings-panel\[hidden\]\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/\.settings-tab\s*\{[^}]*min-height:\s*44px/);
    expect(detailCss).toMatch(/\.tabs\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(detailCss).toMatch(/\.two\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(detailCss).toMatch(/@media \(max-width: 1100px\)[\s\S]*\.two\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });
});
