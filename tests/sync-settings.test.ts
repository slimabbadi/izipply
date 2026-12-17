// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SyncSettings } from '../src/entrypoints/dashboard/SyncSettings';

const state = vi.hoisted(() => ({
  changed: null as null | ((changes: Record<string, unknown>, area: string) => void),
  sendMessage: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: state.sendMessage },
    storage: { onChanged: {
      addListener: (listener: typeof state.changed) => { state.changed = listener; },
      removeListener: () => {},
    } },
  },
}));

// Vitest fails the run on an unhandled rejection, so both loads need their own handler.
it('says the sync status could not be loaded, on open and after a later change', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  state.sendMessage.mockRejectedValue(new Error('no background'));
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(SyncSettings)); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Sync status couldn’t be loaded');

    await act(async () => { state.changed!({ syncState: {} }, 'local'); });
    expect(logged).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => { root.unmount(); });
    logged.mockRestore();
  }
});

async function mount(element: ReturnType<typeof createElement>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, unmount: () => act(async () => { root.unmount(); container.remove(); }) };
}

/** Types into a React-controlled input the way a person does, so its onChange runs. */
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const field = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('input')!;

const click = (button: Element | undefined | null) => act(async () => { button?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (container: HTMLElement, name: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === name);

async function submitSettings(container: HTMLElement) {
  await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

const off = { url: '', enabled: false, pending: 0, pendingIds: [] };

it('turns sync on with a one-time code when one is typed, and with a pasted token when not', async () => {
  state.sendMessage.mockReset();
  state.sendMessage.mockImplementation(async (message: { type: string }) => message.type === 'sync-status' ? off : { ok: true });
  const { container, unmount } = await mount(createElement(SyncSettings));
  try {
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'abcd-2345');
    expect(button(container, 'Test connection')!.disabled).toBe(true);
    await submitSettings(container);
    expect(state.sendMessage).toHaveBeenCalledWith({ type: 'sync-pair', url: 'https://jobs.example.com', code: 'abcd-2345' });
    expect(container.textContent).toContain('This browser is connected.');
    expect(field(container, 'One-time code').value).toBe('');

    // The path that was there before: a pasted token, with no code, is sent as it always was.
    const pasted = 'T'.repeat(43);
    await type(field(container, 'Device token'), pasted);
    await submitSettings(container);
    expect(state.sendMessage).toHaveBeenLastCalledWith({ type: 'sync-enable', url: 'https://jobs.example.com', token: pasted });
    expect(state.sendMessage.mock.calls.filter(([message]) => message.type === 'sync-pair')).toHaveLength(1);
  } finally {
    await unmount();
  }
});

it('shows why a code was refused, beside the field that was typed', async () => {
  state.sendMessage.mockReset();
  state.sendMessage.mockImplementation(async (message: { type: string }) =>
    message.type === 'sync-status' ? off : { ok: false, error: 'That code didn’t work.' });
  const { container, unmount } = await mount(createElement(SyncSettings));
  try {
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'ZZZZ-ZZZZ');
    await submitSettings(container);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That code didn’t work.');
    expect(field(container, 'One-time code').value).toBe('ZZZZ-ZZZZ');
  } finally {
    await unmount();
  }
});

it('welcomes a new install with two choices: use locally, or connect with an address and a code', async () => {
  const { Welcome } = await import('../src/entrypoints/dashboard/Welcome');
  state.sendMessage.mockReset();
  state.sendMessage.mockResolvedValue({ ok: false, error: 'That code didn’t work.' });
  location.hash = '#welcome';
  const { container, unmount } = await mount(createElement(Welcome));
  try {
    expect(container.querySelector('h1')?.textContent).toBe('Welcome to izipply');
    expect([...container.querySelectorAll('h2')].map((item) => item.textContent)).toEqual(['Use locally', 'Connect your server']);
    expect(container.querySelector('input')).toBeNull();
    expect([...container.querySelectorAll('.welcome-benefits')].map((list) => list.querySelectorAll('li').length)).toEqual([3, 3]);
    expect(button(container, 'Use locally')?.className).toContain('primary');
    expect(button(container, 'Connect your server')?.className).not.toContain('primary');

    await click(button(container, 'Connect your server'));
    expect(button(container, 'Connect')!.disabled).toBe(true);
    expect(container.querySelector('.setting[data-open]')?.getAttribute('aria-labelledby')).toBe('welcome-server-h');
    expect(button(container, 'Use locally')?.className).not.toContain('primary');
    expect(button(container, 'Connect')?.className).toContain('primary');
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'ABCD-2345');
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(state.sendMessage).toHaveBeenCalledWith({ type: 'sync-pair', url: 'https://jobs.example.com', code: 'ABCD-2345' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That code didn’t work.');
    expect(location.hash).toBe('#welcome');

    state.sendMessage.mockResolvedValue({ ok: true });
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(location.hash).toBe('#profile');

    location.hash = '#welcome';
    await click(button(container, 'Use locally'));
    expect(location.hash).toBe('#profile');
    expect(state.sendMessage).toHaveBeenCalledTimes(2);
  } finally {
    await unmount();
    location.hash = '';
  }
});
