// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { CalendarSubscription } from '@/components/calendar-subscription';
import { click, mount, settle } from './fixtures/dom';

const { createAction, turnOffAction } = vi.hoisted(() => ({ createAction: vi.fn(), turnOffAction: vi.fn() }));
vi.mock('@/lib/actions', () => ({
  createCalendarFeedAction: createAction,
  turnOffCalendarFeedAction: turnOffAction,
}));

const WRITE = vi.fn(() => Promise.resolve());
let mounted: Awaited<ReturnType<typeof mount>>[] = [];
const render = async (initial: Parameters<typeof CalendarSubscription>[0]['initial']) => {
  const view = await mount(createElement(CalendarSubscription, { initial }));
  mounted.push(view);
  return view;
};
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === name);
const clickButton = async (container: ParentNode, name: string) => {
  const found = button(container, name);
  if (!found) throw new Error(`No ${name} button`);
  await click(found);
  await settle();
};

beforeEach(() => {
  createAction.mockReset();
  turnOffAction.mockReset();
  WRITE.mockClear();
  vi.stubGlobal('confirm', vi.fn(() => true));
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: WRITE }, configurable: true });
});
afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('Settings → Calendar subscription', () => {
  it('creates a link, shows it in full once, copies it, and says who can see the dates', async () => {
    createAction.mockResolvedValue({
      url: 'https://jobs.example.com/api/calendar/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics',
      createdAt: '1 Jan 2026',
    });
    const { container } = await render(null);
    const text = container.textContent!;
    expect(text).toContain('Anyone with the link can see these dates');
    expect(text).toContain('Google may take up to a day to update');
    expect(button(container, 'Create link')).toBeTruthy();
    expect(button(container, 'Replace link')).toBeUndefined();
    expect(button(container, 'Turn off')).toBeUndefined();

    await clickButton(container, 'Create link');
    const input = container.querySelector<HTMLInputElement>('input[readonly]')!;
    expect(input.value).toBe('https://jobs.example.com/api/calendar/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics');
    expect(container.textContent).toContain('Created 1 Jan 2026.');
    expect(container.textContent).toContain('Never fetched.');
    expect(button(container, 'Copy')).toBeTruthy();
    expect(button(container, 'Replace link')).toBeTruthy();
    expect(button(container, 'Turn off')).toBeTruthy();

    await clickButton(container, 'Copy');
    expect(WRITE).toHaveBeenCalledWith(input.value);
    expect(container.querySelector('[role=status]')?.textContent).toBe('Copied.');
  });

  it('after a reload shows only creation and fetch dates, never the link, and confirms replace and turn off', async () => {
    createAction.mockResolvedValue({
      url: 'https://jobs.example.com/api/calendar/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB.ics',
      createdAt: '2 Jan 2026',
    });
    turnOffAction.mockResolvedValue(true);
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmMock);
    const { container } = await render({ createdAt: '1 Jan 2026', lastFetchedAt: '2 Jan 2026' });
    expect(container.textContent).toContain('Created 1 Jan 2026. Last fetched 2 Jan 2026.');
    expect(container.querySelector('input')).toBeNull();
    expect(button(container, 'Copy')).toBeUndefined();
    expect(container.textContent).not.toContain('/api/calendar/');

    confirmMock.mockReturnValueOnce(false);
    await clickButton(container, 'Replace link');
    expect(createAction).not.toHaveBeenCalled();
    expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining('old link stops working'));

    confirmMock.mockReturnValueOnce(true);
    await clickButton(container, 'Replace link');
    expect(createAction).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLInputElement>('input[readonly]')?.value).toContain('/api/calendar/BBBB');
    expect(container.textContent).toContain('Created 2 Jan 2026. Never fetched.');

    confirmMock.mockReturnValueOnce(false);
    await clickButton(container, 'Turn off');
    expect(turnOffAction).not.toHaveBeenCalled();

    confirmMock.mockReturnValueOnce(true);
    await clickButton(container, 'Turn off');
    expect(turnOffAction).toHaveBeenCalledTimes(1);
    expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining('no longer see these dates'));
    expect(container.querySelector('input')).toBeNull();
    expect(container.textContent).not.toContain('Created 2 Jan 2026.');
    expect(button(container, 'Create link')).toBeTruthy();
  });

  it('shows the server’s message or a failed action instead of pretending it worked', async () => {
    createAction.mockResolvedValueOnce({ message: 'Set BETTER_AUTH_URL to this server’s public address, then create the link.' });
    const first = await render(null);
    await clickButton(first.container, 'Create link');
    expect(first.container.querySelector('[role=alert]')?.textContent).toBe('Set BETTER_AUTH_URL to this server’s public address, then create the link.');
    expect(first.container.querySelector('input')).toBeNull();

    createAction.mockRejectedValueOnce(new Error('offline'));
    const second = await render(null);
    await clickButton(second.container, 'Create link');
    expect(second.container.querySelector('[role=alert]')?.textContent).toBe('The calendar link wasn’t created. Check your connection and try again.');
  });
});
