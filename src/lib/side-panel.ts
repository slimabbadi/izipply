import { browser } from 'wxt/browser';

interface SidePanelArea {
  open?: (options: { windowId: number }) => Promise<void> | void;
  setPanelBehavior?: (behavior: { openPanelOnActionClick: boolean }) => Promise<void> | void;
}

/** Chrome exposes `sidePanel` only where the side panel exists; Firefox and some tests have no API at all. */
function sidePanelArea(): SidePanelArea | undefined {
  const area = (browser as unknown as { sidePanel?: unknown }).sidePanel;
  return area && typeof area === 'object' ? area as SidePanelArea : undefined;
}

export function canOpenSidePanel(): boolean {
  return typeof sidePanelArea()?.open === 'function';
}

export function canConfigureSidePanel(): boolean {
  return typeof sidePanelArea()?.setPanelBehavior === 'function';
}

export function sidePanelAvailable(): boolean {
  return canOpenSidePanel() || canConfigureSidePanel();
}

/**
 * Opens Chrome's side panel for a window. The API call starts synchronously inside this function,
 * so calling it straight from a click or command handler keeps the browser's user gesture.
 * Resolves false when the browser has no side panel API.
 */
export function openSidePanel(windowId: number): Promise<boolean> {
  const area = sidePanelArea();
  if (typeof area?.open !== 'function') return Promise.resolve(false);
  try {
    return Promise.resolve(area.open({ windowId })).then(() => true);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Keeps Chrome's toolbar click behavior in step with the local setting. No-op without the API. */
export function syncSidePanelBehavior(openPanelOnActionClick: boolean): Promise<boolean> {
  const area = sidePanelArea();
  if (typeof area?.setPanelBehavior !== 'function') return Promise.resolve(false);
  try {
    return Promise.resolve(area.setPanelBehavior({ openPanelOnActionClick })).then(() => true);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
