// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomeLoading from '@/app/(app)/(shell)/loading';
import BoardLoading from '@/app/(app)/(shell)/board/loading';
import CalendarLoading from '@/app/(app)/(shell)/calendar/loading';
import AnalyticsLoading from '@/app/(app)/(shell)/analytics/loading';
import SettingsLoading from '@/app/(app)/(shell)/settings/loading';
import TrashLoading from '@/app/(app)/(shell)/trash/loading';
import JobLoading from '@/app/(app)/(shell)/jobs/[id]/loading';
import homeStyles from '@/app/(app)/(shell)/home.module.css';
import calendarStyles from '@/components/calendar.module.css';
import analyticsStyles from '@/app/(app)/(shell)/analytics/analytics.module.css';
import jobStyles from '@/components/job-detail.module.css';
import { navPendingCss, skeletonCss, skeletonSource } from './fixtures/loading-css';

const loadingPages = [
  { name: 'Home', component: HomeLoading },
  { name: 'Board', component: BoardLoading },
  { name: 'Calendar', component: CalendarLoading },
  { name: 'Analytics', component: AnalyticsLoading },
  { name: 'Settings', component: SettingsLoading },
  { name: 'Trash', component: TrashLoading },
  { name: 'Job detail', component: JobLoading },
];

const render = (component: () => React.ReactElement) => {
  const host = document.createElement('div');
  host.innerHTML = renderToString(createElement(component));
  return host;
};

describe('route loading skeletons', () => {
  it.each(loadingPages)('$name announces loading, marks its content busy and hides the skeleton', ({ component }) => {
    const host = render(component);
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toBe('Loading…');
    expect(status?.classList.contains('sr-only')).toBe(true);
    const skeletons = [...host.querySelectorAll('.skeleton')];
    expect(skeletons.length).toBeGreaterThan(0);
    expect(skeletons.every((skeleton) => skeleton.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it.each(loadingPages)('$name keeps its skeleton decorative, with no content selectors or landmarks', ({ component }) => {
    // Streaming SSR can briefly keep the fallback and the streamed page in the DOM together. A skeleton must
    // never expose the content hooks or landmarks tests and scripts query, or those selectors can resolve to
    // the fallback instead of the page.
    const host = render(component);
    const content = [
      '[data-job-basics]', '[data-whats-new]', '[data-widget]', '[data-page-hydrated]',
      '.job-head', '.job-meta', '.job-wait', '.job-form', '.job-basics', '.timeline', '.card', '.status',
      '.status-select', '.new-reply',
      'a', 'button', 'form', 'input', 'select', 'textarea', 'img', 'nav', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      '[href]', '[id]', '[aria-label]', '[aria-labelledby]',
    ].join(', ');
    expect(host.querySelectorAll(content)).toHaveLength(0);
    expect([...host.querySelectorAll('[role]')].map((node) => node.getAttribute('role'))).toEqual(['status']);
  });

  it('Home mirrors the header, lead card, widget grid and four-stat strip', () => {
    const host = render(HomeLoading);
    expect(host.querySelector('.topbar.page-head')).not.toBeNull();
    expect(host.querySelector('.lede')).not.toBeNull();
    expect(host.querySelectorAll('dl.stats .stat')).toHaveLength(4);
    expect(host.querySelector('.list .skeleton-row')).not.toBeNull();
    expect(host.querySelector(`.${homeStyles.grid}`)).not.toBeNull();
  });

  it('Board mirrors the toolbar and five board columns with cards', () => {
    const host = render(BoardLoading);
    expect(host.querySelector('.topbar.page-head.wide')).not.toBeNull();
    expect(host.querySelector('.list-toolbar')).not.toBeNull();
    expect(host.querySelector('.stage-tabs')).not.toBeNull();
    const columns = host.querySelectorAll('.board > section');
    expect(columns).toHaveLength(5);
    // On phones only the current stage is shown, so the loading board still has one visible column.
    expect([...columns].filter((column) => column.hasAttribute('data-current'))).toEqual([columns[0]]);
    expect(columns[0]!.querySelectorAll('.skeleton-card')).toHaveLength(3);
  });

  it('Calendar mirrors the header, filters and six-week month grid', () => {
    const host = render(CalendarLoading);
    expect(host.querySelector('.topbar.page-head')).not.toBeNull();
    expect(host.querySelector(`.${calendarStyles.month}`)).not.toBeNull();
    expect(host.querySelectorAll(`.${calendarStyles.weekRow}`)).toHaveLength(6);
    expect(host.querySelectorAll(`.${calendarStyles.day}`)).toHaveLength(42);
  });

  it('Analytics mirrors the range controls, stat strip, chart and two-column panels', () => {
    const host = render(AnalyticsLoading);
    expect(host.querySelector(`.${analyticsStyles.controls}`)).not.toBeNull();
    expect(host.querySelectorAll('dl.stats .stat')).toHaveLength(4);
    expect(host.querySelector(`.${analyticsStyles.grid}`)?.querySelectorAll('section')).toHaveLength(2);
  });

  it('Settings mirrors the tabs and setting panels', () => {
    const host = render(SettingsLoading);
    expect(host.querySelector('.topbar.page-head.narrow')).not.toBeNull();
    expect(host.querySelector('.settings-tabs')).not.toBeNull();
    expect(host.querySelector('.settings-panel .setting .setting-body')).not.toBeNull();
  });

  it('Trash mirrors the narrow breadcrumb header and the deleted-jobs card', () => {
    const host = render(TrashLoading);
    expect(host.querySelector('.topbar.narrow .crumbs')).not.toBeNull();
    expect(host.querySelectorAll('[data-trash-skeleton] [data-slot="card-content"] > div')).toHaveLength(3);
  });

  it('Job detail mirrors the job head, link tabs and two-column tab panel', () => {
    const host = render(JobLoading);
    expect(host.querySelector('.topbar .crumbs')).not.toBeNull();
    expect(host.querySelector('.loading-content > header.skeleton-stack')).not.toBeNull();
    // Never reuse .job-head on the aria-hidden skeleton: streaming SSR can briefly keep both in the DOM.
    expect(host.querySelector('.job-head')).toBeNull();
    expect(host.querySelector('.settings-tabs')).not.toBeNull();
    expect(host.querySelector('.settings-panel')).not.toBeNull();
    expect(host.querySelectorAll(`.${jobStyles.two} > .${jobStyles.stack}`)).toHaveLength(2);
  });
});

describe('loading motion rules', () => {
  it('keeps skeleton and nav progress animation inside no-preference and turns motion off under reduce', () => {
    for (const [name, css] of [['skeleton.css', skeletonCss], ['nav pending', navPendingCss]] as const) {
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
      expect(outside, `${name} animations must sit inside prefers-reduced-motion: no-preference`).toEqual([]);
    }
    expect(skeletonSource).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.skeleton \{ animation: skeleton-pulse/);
    expect(readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8')).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \* \{ transition: none !important; animation: none !important; \} \}/);
  });
});
