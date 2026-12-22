import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  createLinkedInHighlights, linkedInJobEvidence, LINKEDIN_JOB_ATTRIBUTES, zeroMatchSelectors,
} from '@/content/linkedin-highlights';
import type { LinkedInHighlightReport } from '@/content/linkedin-highlights';
import { createLinkedInMatcher, isLinkedInJobsPage, LINKEDIN_HOST } from '@/lib/linkedin-match';
import { LINKEDIN_MISMATCH_ATTRIBUTE } from '@/lib/linkedin-health';
import { getApplications } from '@/lib/applications-store';
import { serverOrigin } from '@/lib/sync-status';
import type { SyncState } from '@/lib/sync-status';
import type { TrackedJob } from '@/lib/linkedin-match';
import { TOOLS, watchToolEnabled } from '@/lib/tools';
import { whenAgreed } from '@/lib/consent';
import '@/content/linkedin-highlights.css';

/**
 * LinkedIn renders search results asynchronously after a route change. Five seconds gives a slow response and
 * LinkedIn's lazy card text time to arrive without leaving a broken layout silent; a later mutation re-checks too.
 */
export const LINKEDIN_SETTLE_MS = 5_000;

const NOTICE_TEXT = 'izipply can\'t find LinkedIn\'s job cards on this page, so nothing is highlighted. '
  + 'LinkedIn may have changed its layout.';

/** Per page load, so switching the tool off and on or visiting another jobs route does not repeat them. */
interface PageState {
  w: boolean;
  s: boolean;
}

function startHighlighting(state: PageState) {
  const highlights = createLinkedInHighlights(document);
  let match: ReturnType<typeof createLinkedInMatcher> | undefined;
  let jobLink: ((job: TrackedJob) => string | undefined) | undefined;
  let revision = 0;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let waitingForLoad = false;
  let page: URL | undefined;
  let observingJobs = false;
  let routeChangedAt = 0;
  let routeSucceeded = false;
  let report: LinkedInHighlightReport | undefined;
  let notice: HTMLElement | undefined;

  function removeNotice() {
    notice?.remove();
    notice = undefined;
  }

  function showNotice() {
    if (state.s) return;
    state.s = true;
    const element = document.createElement('div');
    element.setAttribute('data-jobfill-notice', '');
    element.setAttribute('role', 'status');
    element.innerHTML = '<span></span><button type=button>Dismiss</button>';
    element.firstElementChild!.textContent = NOTICE_TEXT;
    element.lastElementChild!.addEventListener('click', removeNotice);
    (document.body ?? document.documentElement).append(element);
    notice = element;
  }

  function setMismatch(next: boolean) {
    document.documentElement.toggleAttribute(LINKEDIN_MISMATCH_ATTRIBUTE, next);
    if (next) showNotice();
    else removeNotice();
  }

  function warnMismatch(current: LinkedInHighlightReport) {
    if (state.w) return;
    state.w = true;
    const evidence = linkedInJobEvidence(document);
    console.warn('izipply: LinkedIn job cards not found; LinkedIn may have changed its layout.', {
      cards: current.cards,
      detail: current.detail,
      unreadable: current.unreadable,
      jobLinks: evidence.jobLinks,
      jobIds: evidence.jobIds,
      zeroSelectors: zeroMatchSelectors(document),
    });
  }

  function clearSettleTimer() {
    clearTimeout(settleTimer);
    settleTimer = undefined;
  }

  function clearLoadListener() {
    if (!waitingForLoad) return;
    waitingForLoad = false;
    window.removeEventListener('load', onLoad);
  }

  function onLoad() {
    clearLoadListener();
    if (observingJobs) scheduleScan();
  }

  function clearRouteHealth() {
    clearSettleTimer();
    clearLoadListener();
    clearTimeout(scanTimer);
    scanTimer = undefined;
    report = undefined;
    routeSucceeded = false;
    routeChangedAt = Date.now();
  }

  function armSettleTimer() {
    clearSettleTimer();
    const remaining = Math.max(0, LINKEDIN_SETTLE_MS - (Date.now() - routeChangedAt));
    settleTimer = setTimeout(checkSettled, remaining);
  }

  function checkSettled() {
    settleTimer = undefined;
    if (!observingJobs || !page) return;
    if (document.readyState !== 'complete') {
      if (!waitingForLoad) {
        waitingForLoad = true;
        window.addEventListener('load', onLoad);
      }
      return;
    }
    if (!report) {
      scheduleScan();
      return;
    }
    evaluate();
  }

  function isMismatch(current: LinkedInHighlightReport) {
    if (current.cards > 0) return current.unreadable > current.cards / 2;
    if (current.detail) return false;
    const evidence = linkedInJobEvidence(document);
    return evidence.jobLinks > 0 || evidence.jobIds > 0;
  }

  function evaluate() {
    if (!report || !page || !isLinkedInJobsPage(page)) return;
    if (report.cards > 0 ? report.unreadable <= report.cards / 2 : report.detail) {
      routeSucceeded = true;
      clearSettleTimer();
      clearLoadListener();
      setMismatch(false);
      return;
    }
    if (routeSucceeded) return;
    if (document.readyState !== 'complete' || Date.now() - routeChangedAt < LINKEDIN_SETTLE_MS) {
      if (!settleTimer && !waitingForLoad) armSettleTimer();
      return;
    }
    if (isMismatch(report)) {
      setMismatch(true);
      warnMismatch(report);
    } else {
      setMismatch(false);
    }
  }

  function scan() {
    clearTimeout(scanTimer);
    scanTimer = undefined;
    if (page && match) {
      report = highlights.render(page, match, jobLink);
      evaluate();
    }
    observer.takeRecords();
  }

  function scheduleScan() {
    scanTimer ??= setTimeout(scan, 100);
  }

  const observer = new MutationObserver(scheduleScan);

  function reloadJobs() {
    const request = ++revision;
    void Promise.all([
      getApplications(),
      browser.storage.local.get('syncState').then((stored) => stored.syncState as SyncState | undefined),
    ]).then(([jobs, state]) => {
      if (revision !== request) return;
      match = createLinkedInMatcher(jobs);
      // With sync on, each badge links to the job's page in the web app, where its emails are.
      const pending = new Set(state?.queue.map((change) => change.kind === 'upsert' ? change.job.id : change.id));
      const origin = state?.token ? serverOrigin(state?.url ?? '') : undefined;
      jobLink = (job) => origin && !pending.has(job.id)
        ? new URL(`/jobs/${encodeURIComponent(job.id)}`, origin).href
        : undefined;
      scheduleScan();
    }, () => {
      if (revision !== request) return;
      match = undefined;
      setMismatch(false);
      highlights.clear();
    });
  }

  const onStorageChange: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && (changes.applications || changes.syncState)) reloadJobs();
  };

  function stopObservingJobs() {
    if (!observingJobs) return;
    observingJobs = false;
    ++revision;
    match = undefined;
    observer.disconnect();
    clearRouteHealth();
    setMismatch(false);
    browser.storage.onChanged.removeListener(onStorageChange);
    highlights.clear();
  }

  function updateRoute() {
    if (page?.href === location.href) return;
    page = new URL(location.href);
    if (!isLinkedInJobsPage(page)) {
      stopObservingJobs();
      return;
    }

    if (observingJobs) {
      clearRouteHealth();
      setMismatch(false);
      scan();
      return;
    }
    observingJobs = true;
    clearRouteHealth();
    setMismatch(false);
    browser.storage.onChanged.addListener(onStorageChange);
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: LINKEDIN_JOB_ATTRIBUTES,
    });
    reloadJobs();
  }

  const navigation = window.navigation;
  navigation?.addEventListener('currententrychange', updateRoute);
  const routeTimer = navigation ? undefined : setInterval(updateRoute, 500);
  updateRoute();

  return () => {
    navigation?.removeEventListener('currententrychange', updateRoute);
    clearInterval(routeTimer);
    stopObservingJobs();
  };
}

export function mountLinkedInHighlighter() {
  let stop: (() => void) | undefined;
  const state: PageState = { w: false, s: false };
  const unwatch = watchToolEnabled(TOOLS.linkedinHighlighter, (enabled) => {
    if (enabled) {
      stop ??= startHighlighting(state);
    } else {
      stop?.();
      stop = undefined;
    }
  });
  return () => {
    unwatch();
    stop?.();
  };
}

export default defineContentScript({
  matches: [`*://*.${LINKEDIN_HOST}/*`],
  runAt: 'document_idle',
  main(ctx) {
    whenAgreed(() => ctx.onInvalidated(mountLinkedInHighlighter()));
  },
});
