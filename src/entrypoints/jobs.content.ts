import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { JOBS_PORT_NAME, watchJobsPage } from '@/content/jobs-in-view';
import type { FollowMessage, OpenMessage } from '@/content/jobs-in-view';
import type { ListedJob } from '@/content/linkedin-highlights';
import { LINKEDIN_HOST } from '@/lib/linkedin-match';

const ATTACHED = '__izipplyJobs';

/**
 * Lists a results page's jobs for the side panel. The panel injects this when it is open on such a page, so other
 * pages never load it, and the page is watched only while the panel is connected.
 */
export default defineContentScript({
  registration: 'runtime',
  matches: [`*://*.${LINKEDIN_HOST}/*`],
  main() {
    const scope = globalThis as Record<string, unknown>;
    if (scope[ATTACHED]) return;
    scope[ATTACHED] = true;
    const seen = new Map<string, ListedJob>();
    browser.runtime.onConnect.addListener((port) => {
      if (port.name !== JOBS_PORT_NAME) return;
      const { follow, open, stop } = watchJobsPage((message) => port.postMessage(message), seen);
      port.onMessage.addListener((message: FollowMessage | OpenMessage) => {
        if (message.type === 'follow') follow(message.on);
        else open(message.id);
      });
      port.onDisconnect.addListener(stop);
    });
  },
});
