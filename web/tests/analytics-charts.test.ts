// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { ChartTypePicker, OutcomeBreakdown, WeeklyActivity, WeeklyChart } from '@/components/AnalyticsCharts';
import type { ChartWeek, OutcomeDatum } from '@/components/AnalyticsCharts';
import { OUTCOME_VIEW_KEY, WEEKLY_CHART_TYPE_KEY } from '@/lib/analytics-view';
import { buttons, click, mount } from './fixtures/dom';

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class PhoneResizeObserver {
  private callback: (entries: { contentRect: { width: number } }[]) => void;
  constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
    this.callback = callback;
  }
  observe() { this.callback([{ contentRect: { width: 358 } }]); }
  unobserve() {}
  disconnect() {}
}

const weeks: ChartWeek[] = [
  { week: '2026-01-05', label: '5 Jan', days: '5 Jan – 11 Jan 2026', count: 2, heard: 1, interviewing: 1, href: '/analytics?week=2026-01-05' },
  { week: '2026-01-12', label: '12 Jan', days: '12 Jan – 18 Jan 2026', count: 1, heard: 1, interviewing: 0, href: '/analytics?week=2026-01-12' },
  { week: '2026-01-19', label: '19 Jan', days: '19 Jan – 25 Jan 2026', count: 0, heard: 0, interviewing: 0, href: '/analytics?week=2026-01-19' },
  { week: '2026-01-26', label: '26 Jan', days: '26 Jan – 1 Feb 2026', count: 3, heard: 2, interviewing: 0, href: '/analytics?week=2026-01-26' },
];

const outcomes: OutcomeDatum[] = [
  { key: 'offer', label: 'Offer', tone: 's-offer', count: 1 },
  { key: 'waiting', label: 'Still waiting', tone: 's-applied', count: 2 },
  { key: 'rejected', label: 'Rejected', tone: 's-rejected', count: 0 },
];

const pressed = (container: ParentNode, name: string) => {
  const button = buttons(container).find((item) => item.textContent?.trim() === name);
  if (!button) throw new Error(`No ${name} button.`);
  return button.getAttribute('aria-pressed');
};

const reset = () => {
  writeStorage('local', WEEKLY_CHART_TYPE_KEY, 'bars');
  writeStorage('local', OUTCOME_VIEW_KEY, 'bar');
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the analytics pickers', () => {
  it('offers the four chart types with Bars pressed by default, and saves a choice', async () => {
    reset();
    const { container, unmount } = await mount(createElement(ChartTypePicker));
    expect(buttons(container).map((button) => button.textContent?.trim())).toEqual(['Bars', 'Line', 'Area', 'Table']);
    expect(container.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Chart type');
    expect(pressed(container, 'Bars')).toBe('true');

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Line')!);
    expect(pressed(container, 'Line')).toBe('true');
    expect(pressed(container, 'Bars')).toBe('false');
    expect(readStorage('local', WEEKLY_CHART_TYPE_KEY)).toBe('line');

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Table')!);
    expect(pressed(container, 'Table')).toBe('true');
    expect(readStorage('local', WEEKLY_CHART_TYPE_KEY)).toBe('table');
    await unmount();
  });

  it('renders the server default even when this browser has a saved choice', async () => {
    reset();
    writeStorage('local', WEEKLY_CHART_TYPE_KEY, 'area');
    writeStorage('local', OUTCOME_VIEW_KEY, 'donut');
    const chartHtml = renderToString(createElement(ChartTypePicker));
    expect(chartHtml).toContain('aria-pressed="true">Bars</button>');
    expect(chartHtml).toContain('aria-pressed="false">Area</button>');
    const outcomeHtml = renderToString(createElement(OutcomeBreakdown, { outcomes, sent: 3 }));
    expect(outcomeHtml).toContain('aria-pressed="true">Bar</button>');
    expect(outcomeHtml).toContain('aria-pressed="false">Donut</button>');
    const activityHtml = renderToString(createElement(WeeklyActivity, {
      weeks, average: 1.5, label: 'Applications sent each week',
    }));
    expect(activityHtml).toContain('data-chart="bars"');
    expect(activityHtml).not.toContain('data-chart="area"');
  });

  it('keeps working when storage refuses the write, until the page closes', async () => {
    reset();
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const { container, unmount } = await mount(createElement('div', null,
      createElement(ChartTypePicker),
      createElement(WeeklyActivity, { weeks, average: 1.5, label: 'Applications sent each week' }),
      createElement(OutcomeBreakdown, { outcomes, sent: 3 }),
    ));
    const line = buttons(container).find((button) => button.textContent?.trim() === 'Line')!;
    await click(line);
    expect(line.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('svg')!.getAttribute('data-chart')).toBe('line');
    const donut = buttons(container).find((button) => button.textContent?.trim() === 'Donut')!;
    await click(donut);
    expect(donut.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-arc]')).not.toBeNull();
    blocked.mockRestore();
    await click(buttons(container).find((button) => button.textContent?.trim() === 'Bars')!);
    await click(buttons(container).find((button) => button.textContent?.trim() === 'Bar')!);
    await unmount();
    reset();
  });
});

describe('Weekly activity', () => {
  it('draws bars by default, then lines, areas and the open table with the matching key', async () => {
    reset();
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const { container, unmount } = await mount(createElement('div', null,
      createElement(ChartTypePicker),
      createElement(WeeklyActivity, { weeks, average: 1.5, label: 'Applications sent each week' }),
    ));

    expect(container.querySelector('svg')!.getAttribute('data-chart')).toBe('bars');
    expect(container.querySelectorAll('[data-part]').length).toBeGreaterThan(0);
    expect(container.querySelector('[aria-label="Chart key"]')!.textContent).toContain('Heard back, no interview');
    expect(container.textContent).toContain('Average 1.5 sent a week');
    expect(container.querySelector('details summary')!.textContent).toBe('Show weekly numbers');

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Line')!);
    expect(container.querySelector('svg')!.getAttribute('data-chart')).toBe('line');
    expect([...container.querySelectorAll('svg [data-series]')].map((path) => path.getAttribute('data-series')))
      .toEqual(['sent', 'heard', 'interviewing']);
    expect(container.querySelectorAll('[data-part]')).toHaveLength(0);
    const sentLine = container.querySelector('svg [data-series="sent"]')!.getAttribute('d')!;
    expect(sentLine).toBe('M105.75 68L257.25 126L408.75 184L560.25 10');
    expect(container.querySelector('[aria-label="Chart key"]')!.textContent)
      .toBe('SentHeard backInterviewedAverage 1.5 sent a week');
    expect(container.querySelector('svg')!.getAttribute('aria-label'))
      .toBe('Applications sent each week. Use the left and right arrow keys to move between weeks.');
    expect([...container.querySelectorAll('svg a[data-index]')].map((week) => week.getAttribute('aria-label'))).toEqual([
      '5 Jan – 11 Jan 2026: 2 sent, 1 heard back, 1 interviewed',
      '12 Jan – 18 Jan 2026: 1 sent, 1 heard back, 0 interviewed',
      '19 Jan – 25 Jan 2026: 0 sent, 0 heard back, 0 interviewed',
      '26 Jan – 1 Feb 2026: 3 sent, 2 heard back, 0 interviewed',
    ]);
    // Each week links to its counted jobs, so both pointer and keyboard activation open them.
    expect([...container.querySelectorAll('svg a[data-index]')].map((week) => week.getAttribute('href')))
      .toEqual(weeks.map((week) => week.href));
    expect(container.querySelectorAll('svg a[data-index][tabindex="0"]')).toHaveLength(1);

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Area')!);
    expect(container.querySelector('svg')!.getAttribute('data-chart')).toBe('area');
    expect([...container.querySelectorAll('svg [data-area]')].map((path) => path.getAttribute('data-area')))
      .toEqual(['sent', 'heard', 'interviewing']);

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Table')!);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('details')).toBeNull();
    expect(container.textContent).not.toContain('Show weekly numbers');
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(4);
    expect([...rows[0]!.querySelectorAll('th, td')].map((cell) => cell.textContent)).toEqual(['5 Jan', '2', '1', '1']);
    expect(rows[0]!.querySelector('th a')?.getAttribute('href')).toBe('/analytics?week=2026-01-05');
    expect([...rows[3]!.querySelectorAll('th, td')].map((cell) => cell.textContent)).toEqual(['26 Jan', '3', '2', '0']);
    // The table still has one tab stop per week, not one per cell, and its caption names it.
    expect(container.querySelector('caption')!.textContent).toBe('Applications sent each week');
    await unmount();
    reset();
  });

  it('keeps the chosen chart when it is drawn again for another range', async () => {
    reset();
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const page = (list: ChartWeek[]) => createElement('div', null,
      createElement(ChartTypePicker),
      createElement(WeeklyActivity, { weeks: list, average: 1, label: 'Applications sent each week' }),
    );
    const first = await mount(page(weeks));
    await click(buttons(first.container).find((button) => button.textContent?.trim() === 'Line')!);

    // A range change hands the mounted chart other weeks, or mounts it again after an empty range or a reload.
    await first.rerender(page(weeks.slice(0, 2)));
    expect(pressed(first.container, 'Line')).toBe('true');
    expect(first.container.querySelector('svg')!.getAttribute('data-chart')).toBe('line');
    await first.unmount();
    const again = await mount(page(weeks.slice(2)));
    expect(pressed(again.container, 'Line')).toBe('true');
    expect(again.container.querySelector('svg')!.getAttribute('data-chart')).toBe('line');
    await again.unmount();
    reset();
  });

  it('draws a single week, all-zero weeks and 52 weeks without broken points', async () => {
    reset();
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const zero: ChartWeek[] = [
      { week: '2026-01-05', label: '5 Jan', days: '5 Jan – 11 Jan 2026', count: 0, heard: 0, interviewing: 0 },
      { week: '2026-01-12', label: '12 Jan', days: '12 Jan – 18 Jan 2026', count: 0, heard: 0, interviewing: 0 },
    ];
    const many: ChartWeek[] = Array.from({ length: 52 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, 5 + index * 7));
      const label = `${date.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getUTCMonth()]}`;
      return { week: date.toISOString().slice(0, 10), label, days: label, count: index % 3, heard: index % 2, interviewing: 0 };
    });

    const cases: [string, ChartWeek[], number, 'bars' | 'line' | 'area'][] = [
      ['zero', zero, 0, 'bars'],
      ['line-zero', zero, 0, 'line'],
      ['area-zero', zero, 0, 'area'],
      ['one-line', [weeks[0]!], 2, 'line'],
      ['one-area', [weeks[0]!], 2, 'area'],
    ];
    for (const [name, list, average, type] of cases) {
      const { container, unmount } = await mount(createElement(WeeklyChart, {
        weeks: list, average, label: 'Applications sent each week', type,
      }));
      const svg = container.querySelector('svg')!;
      expect(svg, name).not.toBeNull();
      for (const path of svg.querySelectorAll('path')) {
        expect(path.getAttribute('d'), name).not.toContain('NaN');
      }
      for (const text of svg.querySelectorAll('text')) {
        expect(text.textContent, name).not.toContain('NaN');
      }
      if (name.startsWith('one-')) {
        expect(svg.querySelectorAll('[data-points] > *'), name).toHaveLength(3);
      }
      await unmount();
    }

    // 52 weeks at phone width: three straight lines stay, markers drop out so the points do not merge.
    vi.stubGlobal('ResizeObserver', PhoneResizeObserver);
    const phone = await mount(createElement(WeeklyChart, {
      weeks: many, average: 1, label: 'Applications sent each week', type: 'line',
    }));
    const phoneSvg = phone.container.querySelector('svg')!;
    expect(phoneSvg.querySelectorAll('[data-series]')).toHaveLength(3);
    expect(phoneSvg.querySelectorAll('[data-points]')).toHaveLength(0);
    expect(phoneSvg.getAttribute('viewBox')).toBe('0 0 358 208');
    for (const path of phoneSvg.querySelectorAll('path')) {
      expect(path.getAttribute('d')).not.toContain('NaN');
    }
    await phone.unmount();
  });
});

describe('Where they stand now', () => {
  it('switches between the bar and a donut with the total in the middle and the list as legend', async () => {
    reset();
    const { container, unmount } = await mount(createElement(OutcomeBreakdown, { outcomes, sent: 3 }));
    expect(container.querySelector('[data-view="bar"] > div[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Outcome view');

    await click(buttons(container).find((button) => button.textContent?.trim() === 'Donut')!);
    expect(container.querySelector('svg')).not.toBeNull();
    expect([...container.querySelectorAll('[data-arc]')].map((arc) => arc.getAttribute('data-arc')))
      .toEqual(['offer', 'waiting']);
    expect(container.querySelectorAll('[data-arc][data-full]')).toHaveLength(0);
    expect(container.querySelector('svg + span')!.textContent).toBe('3sent');
    const legend = [...container.querySelectorAll('[data-outcome]')].map((row) => ({
      key: row.getAttribute('data-outcome'),
      text: row.textContent,
    }));
    expect(legend).toEqual([
      { key: 'offer', text: 'Offer133%' },
      { key: 'waiting', text: 'Still waiting267%' },
      { key: 'rejected', text: 'Rejected00%' },
    ]);
    expect(readStorage('local', OUTCOME_VIEW_KEY)).toBe('donut');
    await unmount();
    reset();
  });

  it('shows a no-response closure in both the bar and donut outcomes', async () => {
    reset();
    const withClosed: OutcomeDatum[] = [
      ...outcomes,
      { key: 'noResponse', label: 'No response', tone: 'neutral', count: 1 },
    ];
    const { container, unmount } = await mount(createElement(OutcomeBreakdown, { outcomes: withClosed, sent: 4 }));
    const bar = container.querySelector('[data-outcome="noResponse"]')!;
    expect(bar.textContent).toBe('No response125%');
    await click(buttons(container).find((button) => button.textContent?.trim() === 'Donut')!);
    expect([...container.querySelectorAll('[data-arc]')].map((arc) => arc.getAttribute('data-arc'))).toContain('noResponse');
    expect(container.querySelector('[data-outcome="noResponse"]')!.textContent).toBe('No response125%');
    await unmount();
    reset();
  });

  it('draws a single 100% outcome as a full ring and zero outcomes as no arcs', async () => {
    reset();
    writeStorage('local', OUTCOME_VIEW_KEY, 'donut');
    const single = await mount(createElement(OutcomeBreakdown, {
      outcomes: [{ key: 'offer', label: 'Offer', tone: 's-offer', count: 1 }], sent: 1,
    }));
    expect(single.container.querySelectorAll('[data-arc]')).toHaveLength(1);
    expect(single.container.querySelector('[data-arc]')!.getAttribute('data-full')).toBe('true');
    await single.unmount();

    const none = await mount(createElement(OutcomeBreakdown, {
      outcomes: [{ key: 'offer', label: 'Offer', tone: 's-offer', count: 0 }], sent: 0,
    }));
    expect(none.container.querySelectorAll('[data-arc]')).toHaveLength(0);
    expect(none.container.querySelector('svg')).not.toBeNull();
    await none.unmount();
    reset();
  });
});
