// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CHECK_WAIT_MS, CheckEmail } from '@/components/check-email';
import { NoticeProvider } from '@/components/notice';
import { UpdateCheck } from '@/components/update-check';
import type { GmailCheck } from '@/lib/sidebar';
import { click, mount } from './fixtures/dom';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => createElement('a', { href, ...rest }, children),
}));

const views: Awaited<ReturnType<typeof mount>>[] = [];
const checked: GmailCheck = { ranAt: 1000, ran: '09:10', paused: null, reconnect: false, problem: '' };
const email = (mail: GmailCheck | null, check: () => Promise<void>, demo = false) =>
  createElement(NoticeProvider, null, createElement(CheckEmail, { mail, demo, check }));
const show = async (element: React.ReactElement) => {
  const view = await mount(element);
  views.push(view);
  return view;
};
const tool = () => document.querySelector<HTMLElement>('.sidebar-tool')!;
const toast = () => document.querySelector('.toast-area')!.textContent;
const altM = () => act(async () => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'µ', code: 'KeyM', altKey: true, bubbles: true, cancelable: true }));
});

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  router.refresh.mockReset();
});
afterEach(async () => {
  for (const view of views.splice(0)) await view.unmount();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('says the email is checked only once the worker has recorded a newer check', async () => {
  const check = vi.fn(async () => {});
  const { rerender } = await show(email(checked, check));
  expect(tool().textContent).toBe('Check email09:10');
  await altM();
  await click(tool());
  expect(check).toHaveBeenCalledTimes(1);
  await rerender(email({ ...checked }, check));
  expect(tool().textContent).toBe('Checking email');
  expect(toast()).not.toContain('Email checked');
  await rerender(email({ ...checked, ranAt: 2000, ran: '09:14' }, check));
  expect(tool().textContent).toBe('Check email09:14');
  expect(toast()).toContain('Email checked.');
  await act(async () => { vi.advanceTimersByTime(CHECK_WAIT_MS); });
  expect(router.refresh).not.toHaveBeenCalled();
});

it('shows what went wrong when the check ends with a problem', async () => {
  const check = async () => {};
  const { rerender } = await show(email(checked, check));
  await click(tool());
  await rerender(email({ ...checked, ranAt: 2000, problem: 'Gmail could not be reached.' }, check));
  expect(toast()).toContain('Gmail could not be reached.');
  expect(toast()).not.toContain('Email checked');
  expect(tool().textContent).toBe('Check emailFailed');
});

it('stops waiting, says so and looks once when no answer comes, and drops the wait when it goes away', async () => {
  const { unmount } = await show(email(checked, async () => {}));
  await click(tool());
  await act(async () => { vi.advanceTimersByTime(CHECK_WAIT_MS); });
  expect(toast()).toContain('hasn’t finished yet');
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await click(tool());
  views.length = 0;
  await unmount();
  vi.advanceTimersByTime(CHECK_WAIT_MS);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it('says when the request itself failed, and can be pressed again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const check = vi.fn(async () => { throw new Error('offline'); });
  await show(email(checked, check));
  await click(tool());
  expect(toast()).toContain('Couldn’t ask for a check');
  await click(tool());
  expect(check).toHaveBeenCalledTimes(2);
});

it('asks for nothing while Gmail is paused, disconnected or in the demo', async () => {
  const check = vi.fn(async () => {});
  const { rerender } = await show(email({ ...checked, paused: { until: Date.now() + 60_000, at: '09:30' } }, check));
  await click(tool());
  expect(toast()).toContain('The next check can run at 09:30');
  await rerender(email({ ...checked, reconnect: true }, check));
  expect(tool().textContent).toBe('Reconnect email');
  await rerender(email(null, check));
  expect(tool().textContent).toBe('Connect email');
  await altM();
  expect(router.push).toHaveBeenCalledWith('/settings?tab=connection#gmail-h');
  await rerender(email(null, check, true));
  await click(tool());
  expect(toast()).toContain('isn’t read in the demo');
  expect(check).not.toHaveBeenCalled();
});

const versions = (running: string, latest: string) =>
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ running, latest })));
const update = (version: string, demo = false) => createElement(NoticeProvider, null, createElement(UpdateCheck, { version, demo }));

it('asks for the newest version only when pressed', async () => {
  versions('v0.9.31', 'v0.9.31');
  await show(update('v0.9.31'));
  expect(fetch).not.toHaveBeenCalled();
  await click(tool());
  expect(toast()).toContain('You have the newest version, v0.9.31.');
  expect(tool().textContent).toBe('Check for updatesv0.9.31');
});

it('links a newer release, and offers a reload when the server already moved on', async () => {
  versions('v0.9.31', 'v0.9.32');
  const first = await show(update('v0.9.31'));
  await click(tool());
  expect(tool().getAttribute('href')).toBe('https://github.com/slimabbadi/izipply/releases/tag/v0.9.32');
  await first.unmount();
  views.length = 0;
  versions('v0.9.32', 'v0.9.32');
  await show(update('v0.9.31'));
  await click(tool());
  expect(tool().textContent).toBe('Reload to updatev0.9.32');
});

it('never calls a development build the newest, and says when the check failed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  versions('dev', 'v0.9.31');
  await show(update('dev'));
  await click(tool());
  expect(toast()).toContain('This is a development build. The newest release is v0.9.31.');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'x' }, { status: 502 })));
  await click(tool());
  expect(toast()).toContain('Couldn’t check for updates');
});
