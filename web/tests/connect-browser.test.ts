// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectBrowser } from '@/components/connect-browser';
import { click, mount, settle, submit } from './fixtures/dom';

const { createAction, statusAction, refresh } = vi.hoisted(() => ({
  createAction: vi.fn(),
  statusAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/lib/actions', () => ({
  createPairingCodeAction: createAction,
  pairingStatusAction: statusAction,
}));

const WRITE = vi.fn(() => Promise.resolve());
let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const open = async () => {
  const view = await mount(createElement(ConnectBrowser));
  mounted.push(view);
  return view;
};

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === name);

beforeEach(() => {
  createAction.mockReset();
  statusAction.mockReset();
  refresh.mockReset();
  WRITE.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: WRITE }, configurable: true });
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Settings → Connect a browser', () => {
  it('shows a visual loading state while the code is being made, then waiting, then a connected confirmation', async () => {
    let finish: (value: unknown) => void = () => {};
    createAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    statusAction.mockResolvedValue({ state: 'connected', deviceName: 'E2E laptop' });
    const { container } = await open();

    await submit(container.querySelector('form')!);
    expect(container.querySelector('[role="status"][data-state="loading"]')?.textContent).toContain('Creating your one-time code');
    expect(button(container, 'Creating…')?.hasAttribute('disabled')).toBe(true);

    vi.useFakeTimers();
    await act(async () => {
      finish({ id: 'code-1', code: 'ABCD-2345', expiresAt: Date.now() + 600_000, address: 'https://jobs.example.com', deviceName: 'Covered laptop' });
    });
    const waiting = container.querySelector('[role="status"][data-state="loading"]');
    expect(waiting?.textContent).toContain('Waiting for your browser');
    expect(waiting?.querySelector('[class*="spinner"]')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
      await Promise.resolve();
    });
    const success = container.querySelector('[data-state="success"]');
    expect(success?.textContent).toContain('E2E laptop connected');
    expect(success?.textContent).toContain('Next step');
    expect(success?.querySelector('[class*="badge"]')).toBeTruthy();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('copies the code with a clear confirmation and lets an immediate retry after a copy failure', async () => {
    createAction.mockResolvedValue({ id: 'code-2', code: 'ABCD-2345', expiresAt: Date.now() + 600_000, address: 'https://jobs.example.com', deviceName: 'Covered laptop' });
    statusAction.mockReturnValue(new Promise(() => {}));
    const { container } = await open();
    await submit(container.querySelector('form')!);
    await settle();

    WRITE.mockRejectedValueOnce(new Error('clipboard blocked'));
    await click(button(container, 'Copy code')!);
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t copy the code');
    expect(button(container, 'Copy code')).toBeTruthy();

    WRITE.mockResolvedValueOnce(undefined);
    await click(button(container, 'Copy code')!);
    await settle();
    expect(WRITE).toHaveBeenCalledWith('ABCD-2345');
    expect(container.querySelector('[data-state="loading"]')?.textContent).toContain('Waiting for your browser');
    expect(container.textContent).toContain('Code copied. Paste it in the extension.');
    expect(button(container, 'Copied')).toBeTruthy();
  });

  it('keeps failures accessible and the create button usable for a retry', async () => {
    createAction.mockResolvedValueOnce({ message: 'Enter a device name of up to 80 characters.' });
    const { container } = await open();
    await submit(container.querySelector('form')!);
    await settle();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Enter a device name of up to 80 characters.');
    expect(button(container, 'Create code')?.hasAttribute('disabled')).toBe(false);

    createAction.mockResolvedValueOnce({ id: 'code-3', code: 'EFGH-6789', expiresAt: Date.now() + 600_000, address: 'https://jobs.example.com', deviceName: 'Retry laptop' });
    statusAction.mockResolvedValue({ state: 'waiting' });
    await submit(container.querySelector('form')!);
    await settle();
    expect(container.querySelector('[data-state="loading"]')?.textContent).toContain('Waiting for your browser');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
