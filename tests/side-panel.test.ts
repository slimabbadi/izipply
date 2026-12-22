import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  sidePanel: undefined as undefined | {
    open?: (options: { windowId: number }) => Promise<void> | void;
    getLayout?: () => Promise<{ side: 'left' | 'right' }>;
    setPanelBehavior?: (behavior: { openPanelOnActionClick: boolean }) => Promise<void> | void;
  },
}));

vi.mock('wxt/browser', () => ({
  browser: {
    get sidePanel() {
      return h.sidePanel;
    },
  },
}));

import {
  canConfigureSidePanel,
  canOpenSidePanel,
  openSidePanel,
  sidePanelAvailable,
  sidePanelSide,
  syncSidePanelBehavior,
} from '../src/lib/side-panel';

beforeEach(() => {
  h.sidePanel = undefined;
});

it('degrades cleanly when the browser has no sidePanel API', async () => {
  expect(sidePanelAvailable()).toBe(false);
  expect(canOpenSidePanel()).toBe(false);
  expect(canConfigureSidePanel()).toBe(false);
  await expect(openSidePanel(12)).resolves.toBe(false);
  await expect(syncSidePanelBehavior(true)).resolves.toBe(false);
  await expect(sidePanelSide()).resolves.toBeUndefined();
});

it('feature-detects each sidePanel method separately', () => {
  h.sidePanel = { open: vi.fn(async () => {}) };
  expect(sidePanelAvailable()).toBe(true);
  expect(canOpenSidePanel()).toBe(true);
  expect(canConfigureSidePanel()).toBe(false);

  h.sidePanel = { setPanelBehavior: vi.fn(async () => {}) };
  expect(sidePanelAvailable()).toBe(true);
  expect(canOpenSidePanel()).toBe(false);
  expect(canConfigureSidePanel()).toBe(true);
});

it('calls open synchronously with the window id so a click keeps the user gesture', async () => {
  let release: () => void = () => {};
  const open = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  h.sidePanel = { open };

  const pending = openSidePanel(42);
  expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 42 });
  release();
  await expect(pending).resolves.toBe(true);
});

it('sets the toolbar click behavior and passes rejections through', async () => {
  const setPanelBehavior = vi.fn(async () => {});
  h.sidePanel = { setPanelBehavior };
  await expect(syncSidePanelBehavior(true)).resolves.toBe(true);
  expect(setPanelBehavior).toHaveBeenCalledExactlyOnceWith({ openPanelOnActionClick: true });
  await expect(syncSidePanelBehavior(false)).resolves.toBe(true);
  expect(setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: false });

  const failure = new Error('not allowed');
  h.sidePanel = { open: () => { throw failure; } };
  await expect(openSidePanel(1)).rejects.toBe(failure);
});
