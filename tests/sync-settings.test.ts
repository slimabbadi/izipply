import { readFileSync } from 'node:fs';
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SyncSettings } from '../src/entrypoints/dashboard/SyncSettings';

const state = vi.hoisted(() => ({
  changed: null as null | ((changes: Record<string, unknown>, area: string) => void),
  sendMessage: vi.fn(),
  store: vi.fn(async (_items: Record<string, unknown>) => undefined),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: state.sendMessage },
    storage: { local: { set: state.store }, onChanged: {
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
    expect([...container.querySelectorAll('h2')].map((item) => item.textContent)).toEqual(['What izipply reads and saves', 'Use locally', 'Connect your server']);
    expect(container.querySelector('input')).toBeNull();
    expect([...container.querySelectorAll('.welcome-benefits')].map((list) => list.querySelectorAll('li').length)).toEqual([3, 3]);
    expect(button(container, 'Agree and use locally')?.className).toContain('primary');
    expect(button(container, 'Agree and connect')?.className).not.toContain('primary');

    await click(button(container, 'Agree and connect'));
    expect(button(container, 'Connect')!.disabled).toBe(true);
    expect(container.querySelector('.setting[data-open]')?.getAttribute('aria-labelledby')).toBe('welcome-server-h');
    expect(button(container, 'Agree and use locally')?.className).not.toContain('primary');
    expect(button(container, 'Connect')?.className).toContain('primary');
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'ABCD-2345');
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(state.sendMessage).toHaveBeenCalledWith({ type: 'sync-pair', url: 'https://jobs.example.com', code: 'ABCD-2345' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That code didn’t work.');
    expect(location.hash).toBe('#welcome');

    state.sendMessage.mockResolvedValue({ ok: true });
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(location.hash).toBe('#welcome');
    const success = container.querySelector('[data-state="success"]');
    expect(success?.textContent).toContain('Connected to your server');
    expect(success?.textContent).toContain('https://jobs.example.com');
    expect(success?.textContent).toContain('Next step');
    expect(success?.querySelector('.success-badge')).toBeTruthy();
    await click(button(container, 'Continue to Profile'));
    expect(location.hash).toBe('#profile');

    location.hash = '#welcome';
    await click(button(container, 'Agree and use locally'));
    expect(location.hash).toBe('#profile');
    expect(state.sendMessage).toHaveBeenCalledTimes(2);
  } finally {
    await unmount();
    location.hash = '';
  }
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = () => act(async () => { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });

it('shows a spinner and disabled fields while SyncSettings pairs, then a success badge, and retries cleanly after an error', async () => {
  state.sendMessage.mockReset();
  let next = deferred<{ ok: boolean; error?: string }>();
  state.sendMessage.mockImplementation((message: { type: string }) => message.type === 'sync-status' ? Promise.resolve(off) : next.promise);
  const { container, unmount } = await mount(createElement(SyncSettings));
  try {
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'ABCD-2345');
    await submitSettings(container);

    const loading = container.querySelector('.pair-progress[role="status"][data-state="loading"]');
    expect(loading?.textContent).toContain('Connecting to your server');
    expect(loading?.querySelector('.spinner')).toBeTruthy();
    expect(field(container, 'Server URL').disabled).toBe(true);
    expect(field(container, 'One-time code').disabled).toBe(true);
    expect(button(container, 'Turn on sync')!.disabled).toBe(true);

    await act(async () => { next.resolve({ ok: false, error: 'That code didn’t work.' }); await next.promise; });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That code didn’t work.');
    expect(container.querySelector('.pair-progress')).toBeNull();
    expect(field(container, 'Server URL').disabled).toBe(false);
    expect(field(container, 'One-time code').disabled).toBe(false);
    expect(button(container, 'Turn on sync')!.disabled).toBe(false);

    next = deferred<{ ok: boolean; error?: string }>();
    await submitSettings(container);
    expect(container.querySelector('.pair-progress')).toBeTruthy();
    await act(async () => { next.resolve({ ok: true }); await next.promise; });
    await flush();

    const success = container.querySelector('.pair-success[role="status"][data-state="success"]');
    expect(success?.textContent).toContain('This browser is connected.');
    expect(success?.textContent).toContain('Server: https://jobs.example.com');
    expect(success?.querySelector('.success-badge')).toBeTruthy();
    expect(container.querySelector('.pair-progress')).toBeNull();
    expect(field(container, 'One-time code').value).toBe('');
    expect(field(container, 'One-time code').disabled).toBe(false);
  } finally {
    await unmount();
  }
});

it('records the agreement on either choice, before anything else happens, and not on opening the page', async () => {
  const { Welcome } = await import('../src/entrypoints/dashboard/Welcome');
  state.sendMessage.mockReset();
  for (const name of ['Agree and use locally', 'Agree and connect']) {
    state.store.mockClear();
    location.hash = '#welcome';
    const { container, unmount } = await mount(createElement(Welcome));
    try {
      const reads = container.querySelector('.welcome-reads')!;
      expect([...reads.querySelectorAll('dt')].map((term) => term.textContent))
        .toEqual(['Pages you open', 'Your details', 'Your applications', 'Where it goes']);
      // The disclosure comes before the buttons that agree to it.
      expect(reads.compareDocumentPosition(button(container, name)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(state.store).not.toHaveBeenCalled();
      await click(button(container, name));
      expect(state.store).toHaveBeenCalledExactlyOnceWith({ consent: true });
      expect(state.sendMessage).not.toHaveBeenCalled();
    } finally {
      await unmount();
      location.hash = '';
    }
  }
});

it('stays on the welcome page and says so when the agreement could not be saved', async () => {
  const { Welcome } = await import('../src/entrypoints/dashboard/Welcome');
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  state.store.mockRejectedValueOnce(new Error('storage full')).mockRejectedValueOnce(new Error('storage full'));
  location.hash = '#welcome';
  const { container, unmount } = await mount(createElement(Welcome));
  try {
    await click(button(container, 'Agree and use locally'));
    expect(location.hash).toBe('#welcome');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t save your choice. Try again.');
    await click(button(container, 'Agree and connect'));
    expect(container.querySelector('input')).toBeNull();
  } finally {
    await unmount();
    location.hash = '';
    logged.mockRestore();
  }
});

it('shows Welcome pairing progress and lets the owner retry immediately after a failure', async () => {
  const { Welcome } = await import('../src/entrypoints/dashboard/Welcome');
  state.sendMessage.mockReset();
  let next = deferred<{ ok: boolean; error?: string }>();
  state.sendMessage.mockImplementation(() => next.promise);
  location.hash = '#welcome';
  const { container, unmount } = await mount(createElement(Welcome));
  try {
    await click(button(container, 'Agree and connect'));
    await type(field(container, 'Server URL'), 'https://jobs.example.com');
    await type(field(container, 'One-time code'), 'ABCD-2345');
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

    const loading = container.querySelector('.pair-progress[role="status"][data-state="loading"]');
    expect(loading?.textContent).toContain('Connecting to your server');
    expect(loading?.querySelector('.spinner')).toBeTruthy();
    expect(field(container, 'Server URL').disabled).toBe(true);
    expect(field(container, 'One-time code').disabled).toBe(true);
    expect(button(container, 'Connecting…')!.disabled).toBe(true);

    await act(async () => { next.resolve({ ok: false, error: 'That code didn’t work.' }); await next.promise; });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That code didn’t work.');
    expect(container.querySelector('.pair-progress')).toBeNull();
    expect(field(container, 'Server URL').disabled).toBe(false);
    expect(field(container, 'One-time code').disabled).toBe(false);
    expect(button(container, 'Connect')!.disabled).toBe(false);
    expect(location.hash).toBe('#welcome');

    next = deferred<{ ok: boolean; error?: string }>();
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(container.querySelector('.pair-progress')).toBeTruthy();
    await act(async () => { next.resolve({ ok: true }); await next.promise; });
    await flush();
    const success = container.querySelector('.pair-success[role="status"][data-state="success"]');
    expect(success?.textContent).toContain('Connected to your server');
    expect(success?.textContent).toContain('Server: https://jobs.example.com');
    expect(success?.querySelector('.success-badge')).toBeTruthy();
    expect(container.querySelector('.pair-progress')).toBeNull();
    expect(location.hash).toBe('#welcome');
  } finally {
    await unmount();
    location.hash = '';
  }
});


/** Removes top-level blocks whose prelude starts with the given media text, including nested braces. */
function withoutMedia(css: string, media: string): string {
  let rest = '';
  let index = 0;
  while (index < css.length) {
    const start = css.indexOf(media, index);
    if (start < 0) return rest + css.slice(index);
    rest += css.slice(index, start);
    let cursor = css.indexOf('{', start) + 1;
    let depth = 1;
    while (cursor < css.length && depth > 0) {
      if (css[cursor] === '{') depth += 1;
      else if (css[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    index = cursor;
  }
  return rest;
}

it('gates pairing animations behind prefers-reduced-motion: no-preference and turns them off under reduce', () => {
  for (const file of ['web/components/connect-browser.module.css', 'src/entrypoints/dashboard/dashboard.css']) {
    const css = readFileSync(file, 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const noPrefs = withoutMedia(css, '@media (prefers-reduced-motion: no-preference)');
    const withoutMotionOverrides = withoutMedia(noPrefs, '@media (prefers-reduced-motion: reduce)');
    expect(withoutMotionOverrides).not.toMatch(/animation\s*:/);
  }
});
