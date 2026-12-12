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
