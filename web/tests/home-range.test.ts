// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeCustomize } from '@/components/home-customize';
import { HomeEvents } from '@/components/home-events';
import { HomeRange } from '@/components/home-range';
import { DEFAULT_HOME_WIDGETS, HOME_WIDGET_IDS, defaultHomeLayout } from '@/lib/home-layout';
import type { HomeEventGroup, HomeLayout, HomeWidgetId } from '@/lib/home-layout';
import { click, mount, settle, submit } from './fixtures/dom';

const saveRange = vi.hoisted(() => vi.fn());
const saveLayout = vi.hoisted(() => vi.fn());
const resetLayout = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
  unstable_rethrow: (error: unknown) => {
    if (error && typeof error === 'object' && 'digest' in error) throw error;
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/actions', () => ({
  setHomeRangeFormAction: saveRange,
  saveHomeLayoutAction: saveLayout,
  resetHomeLayoutAction: resetLayout,
}));
vi.mock('@/components/notice', () => ({ useNotice: () => notify }));

beforeEach(() => {
  saveRange.mockReset();
  saveLayout.mockReset().mockImplementation(async (layout: HomeLayout) => ({ ok: true, layout }));
  resetLayout.mockReset();
  refresh.mockReset();
  notify.mockReset();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) { this.open = true; },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function close(this: HTMLDialogElement) { this.open = false; },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the Recent events range control', () => {
  it('shows the failure the server action returned where the owner chose the range', async () => {
    saveRange.mockResolvedValueOnce({ ok: false, message: 'Choose 1, 3 or 7 days.' });
    const { container } = await mount(createElement(HomeRange, { range: 3 }));
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(container.querySelector('button[value="3"]')?.getAttribute('aria-pressed')).toBe('true');

    await submit(container.querySelector('form')!);
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Choose 1, 3 or 7 days.');
  });

  it('keeps a failed request visible instead of losing it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    saveRange.mockRejectedValueOnce(failure);
    const { container } = await mount(createElement(HomeRange, { range: 7 }));

    await submit(container.querySelector('form')!);
    expect(container.querySelector('[role=alert]')?.textContent).toBe('That didn’t save. Check your connection and try again.');
    expect(container.textContent).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(failure);
  });
});

const layout = {
  widgets: [
    { id: 'waiting', on: true },
    { id: 'replies', on: true },
    { id: 'schedule', on: true },
  ],
  range: 3,
} satisfies HomeLayout;

const openCustomize = async () => {
  const view = await mount(createElement(HomeCustomize, { layout }));
  const customize = [...view.container.querySelectorAll('button')].find((button) => button.textContent === 'Customize')!;
  await click(customize);
  return view;
};

const widgetsInOrder = (container: ParentNode) =>
  [...container.querySelectorAll<HTMLLIElement>('li[data-widget]')].map((row) => row.dataset.widget);

const pointer = (type: string, target: EventTarget, clientY = 0, pointerId = 1) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  target.dispatchEvent(event);
};

describe('the Customize Home dialog', () => {
  it('reorders by dragging the grip handle and saves that order', async () => {
    const { container, unmount } = await openCustomize();
    expect([...container.querySelectorAll('button')].map((button) => button.textContent?.trim()))
      .not.toContain('Move up');
    expect([...container.querySelectorAll('button')].map((button) => button.textContent?.trim()))
      .not.toContain('Move down');

    const rows = [...container.querySelectorAll<HTMLLIElement>('li[data-widget]')];
    rows.forEach((row, index) => {
      row.getBoundingClientRect = () => ({ top: 100 + index * 60, height: 60 }) as DOMRect;
    });
    const handle = container.querySelector<HTMLButtonElement>('button[aria-label="Reorder Waiting to hear"]')!;
    // Lucide's grip-vertical: six dots.
    expect(handle.querySelector('svg path')?.getAttribute('d')).toContain('M8 12a1 1 0 1 0 2 0');

    await act(async () => { pointer('pointerdown', handle, 130); });
    expect(container.querySelector('li[data-widget="waiting"]')?.getAttribute('data-dragging')).toBe('true');

    // Below the last row's midpoint: the dragged row lands at the end, over the last row.
    await act(async () => { pointer('pointermove', handle, 300); });
    const target = container.querySelector('li[data-widget="schedule"]')!;
    expect(target.getAttribute('data-over')).toBe('true');
    expect(target.getAttribute('data-drop')).toBe('after');

    await act(async () => { pointer('pointerup', handle, 300); });
    expect(widgetsInOrder(container)).toEqual(['replies', 'schedule', 'waiting']);
    expect(container.querySelector('[role=status][aria-live=polite]')?.textContent)
      .toBe('Waiting to hear moved to position 3 of 3');

    await click([...container.querySelectorAll('button')].find((button) => button.textContent === 'Save layout')!);
    await settle();
    expect(saveLayout).toHaveBeenCalledOnce();
    // The server action already revalidates; a second router refresh would repeat the round trip.
    expect(refresh).not.toHaveBeenCalled();
    expect(saveLayout.mock.calls[0]![0]).toEqual({
      widgets: [
        { id: 'replies', on: true },
        { id: 'schedule', on: true },
        { id: 'waiting', on: true },
      ],
      range: 3,
    });
    await unmount();
  });

  it('reorders with ArrowDown and ArrowUp on the handle, announces it and keeps focus on the moved row', async () => {
    const { container, unmount } = await openCustomize();
    const schedule = container.querySelector<HTMLButtonElement>('button[aria-label="Reorder Schedule"]');
    expect(schedule?.querySelector('svg')).not.toBeNull();

    const handle = container.querySelector<HTMLButtonElement>('button[aria-label="Reorder Waiting to hear"]')!;
    handle.focus();
    expect(document.activeElement).toBe(handle);

    await act(async () => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    expect(widgetsInOrder(container)).toEqual(['replies', 'waiting', 'schedule']);
    expect(container.querySelector('[role=status][aria-live=polite]')?.textContent)
      .toBe('Waiting to hear moved to position 2 of 3');
    expect(document.activeElement).toBe(handle);

    await act(async () => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
    expect(widgetsInOrder(container)).toEqual(['waiting', 'replies', 'schedule']);
    expect(container.querySelector('[role=status][aria-live=polite]')?.textContent)
      .toBe('Waiting to hear moved to position 1 of 3');
    expect(document.activeElement).toBe(handle);
    await unmount();
  });

  it('offers all 12 widgets with their default switches, and saves toggling and reordering a default-off widget', async () => {
    const { container, unmount } = await mount(createElement(HomeCustomize, { layout: defaultHomeLayout() }));
    const customize = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Customize')!;
    await click(customize);
    const rows = [...container.querySelectorAll<HTMLLIElement>('li[data-widget]')];
    expect(rows.map((row) => row.dataset.widget)).toEqual([...HOME_WIDGET_IDS]);
    for (const row of rows) {
      const id = row.dataset.widget as HomeWidgetId;
      expect(row.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked, id).toBe(DEFAULT_HOME_WIDGETS[id]);
    }

    const trashCheckbox = container.querySelector<HTMLInputElement>('li[data-widget="trash"] input[type=checkbox]')!;
    await click(trashCheckbox);
    expect(trashCheckbox.checked).toBe(true);
    const handle = container.querySelector<HTMLButtonElement>('button[aria-label="Reorder Trash and ignored mail"]')!;
    await act(async () => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
    expect(widgetsInOrder(container).slice(-2)).toEqual(['trash', 'gmail']);

    await click([...container.querySelectorAll('button')].find((button) => button.textContent === 'Save layout')!);
    await settle();
    expect(saveLayout).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    const saved = saveLayout.mock.calls[0]![0] as HomeLayout;
    expect(saved.widgets.find((widget) => widget.id === 'trash')).toEqual({ id: 'trash', on: true });
    expect(saved.widgets.slice(-2).map((widget) => widget.id)).toEqual(['trash', 'gmail']);
    await unmount();
  });
});

const at = Date.UTC(2026, 11, 16, 14, 30);
const event = (key: string, kind: 'status' | 'reply' | 'job', label: string, status?: 'rejected' | 'applied' | 'withdrawn') => ({
  key, kind, at, time: '14:30', day: '2026-12-16', label, ...(status ? { status } : {}),
  detail: 'Acme · Developer', href: '/jobs/1',
});
const groups: HomeEventGroup[] = [{
  day: '2026-12-16',
  label: 'Today',
  events: [
    event('status:rejected', 'status', 'Moved to Rejected', 'rejected'),
    event('reply:rejected', 'reply', 'Reply filed: Rejection', 'rejected'),
    event('status:applied', 'status', 'Moved to Applied', 'applied'),
    event('status:withdrawn', 'status', 'Moved to Withdrawn', 'withdrawn'),
    event('job:1', 'job', 'Job added'),
    { ...event('reply:unsorted', 'reply', 'Reply filed: New email'), status: undefined },
  ],
}];

describe('the Recent events list', () => {
  it('gives each status word its status colour token and leaves events without a status plain', async () => {
    const statusCss = readFileSync('../src/ui/status-chip.css', 'utf8');
    const tokensCss = readFileSync('../src/ui/tokens.css', 'utf8');
    for (const status of ['rejected', 'applied', 'withdrawn']) {
      expect(statusCss).toMatch(new RegExp(`\\.s-${status}\\s*\\{\\s*--s:\\s*var\\(--s-${status}\\);\\s*\\}`));
      expect(tokensCss).toMatch(new RegExp(`--s-${status}:\\s*#[0-9a-f]{6}`));
    }

    const { container, unmount } = await mount(createElement(HomeEvents, { range: 3, groups }));
    const row = (title: string) => [...container.querySelectorAll('li')].find((item) => item.querySelector('strong')?.textContent === title)!;
    const chip = (title: string) => row(title).querySelector('.status');

    for (const [title, word, status] of [
      ['Moved to Rejected', 'Rejected', 'rejected'],
      ['Reply filed: Rejection', 'Rejection', 'rejected'],
      ['Moved to Applied', 'Applied', 'applied'],
      ['Moved to Withdrawn', 'Withdrawn', 'withdrawn'],
    ] as const) {
      const statusWord = chip(title)!;
      expect(statusWord.textContent).toBe(word);
      expect(statusWord.className).toContain(`s-${status}`);
    }

    expect(row('Moved to Withdrawn').querySelector('strong')?.textContent).toBe('Moved to Withdrawn');
    expect(chip('Job added')).toBeNull();
    expect(chip('Reply filed: New email')).toBeNull();
    await unmount();
  });
});
