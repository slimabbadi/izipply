import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { createPanel } from '@/content/panel';
import { getPanelBridge, PANEL_PORT_NAME } from '@/content/panel-protocol';
import type { PanelBridge } from '@/content/panel-protocol';
import { buildFormReport } from '@/lib/report';
import { getAll } from '@/lib/store';
import { onRequest } from '@/lib/messaging';
import type { FillReport } from '@/lib/types';
import { clearLastFill, getLastFill, onLastFill } from '@/content/last-fill';
import {
  createPanelRefs,
  describeRows,
  serializeLastFill,
  serializePanelState,
} from '@/content/panel-state';
import type { PanelPortMessage, PanelRequest } from '@/content/panel-state';

/**
 * Only injected into the top frame on demand: the in-page panel's DOM and field editors, plus
 * the side panel's RPC handlers and its `izipply-panel` port. Keeping all of it here means
 * ordinary pages never pay for it in content.js.
 */
function registerPanelRpc(bridge: PanelBridge) {
  const refs = createPanelRefs();
  onRequest((raw) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return undefined;
    const msg = raw as PanelRequest;
    if (msg.type === 'panel-reveal') return Promise.resolve(refs.reveal(msg.ref));
    if (msg.type !== 'panel-state') return undefined;
    return getAll().then((data) => {
      const { rows } = describeRows(bridge.deps.describe, data, msg.variantId);
      const report = data.settings.reportUnsupportedForms && rows.length === 0
        ? buildFormReport(document, browser.runtime.getManifest().version)
        : null;
      return serializePanelState({
        job: bridge.deps.job(),
        rows,
        refs,
        report,
        german: document.documentElement.lang.toLowerCase().startsWith('de'),
      });
    });
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PANEL_PORT_NAME) return;
    const push = (report: FillReport | null) => {
      const message: PanelPortMessage = { type: 'last-fill', lastFill: serializeLastFill(report) };
      try {
        port.postMessage(message);
      } catch (error) {
        console.error('izipply: couldn’t send Last fill to the side panel:', error);
      }
    };
    push(getLastFill());
    const stop = onLastFill(push);
    port.onDisconnect.addListener(() => {
      stop();
      // The side panel closed or moved to another tab: Last fill lives only while it is open.
      clearLastFill();
    });
  });
}

export default defineContentScript({
  registration: 'runtime',
  matches: ['<all_urls>'],
  main() {
    const bridge = getPanelBridge();
    // No filler on this page (or a second injection): nothing to attach to.
    if (!bridge) return false;
    if (bridge.attached) return true;
    bridge.attach(createPanel(bridge.deps));
    registerPanelRpc(bridge);
    return true;
  },
});
