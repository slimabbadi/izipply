'use client';

import { useEffect, useRef } from 'react';

/**
 * React streams a page that suspends under loading.tsx into a hidden staging div (ids `S:n`) and
 * reveals it a tick after the load event. While one of those is present the shell is already
 * hydrated, so marking the page before the reveal lets a layout read measure the hidden node
 * (it has text but no client rects).
 */
const STAGED = '[hidden][id^="S:"]';

/**
 * A page renders this with its content so the mark waits until that page's own client components
 * have hydrated, not only the shell around its Suspense boundary. Without it a visual or browser
 * helper could change server-rendered text while React is still comparing that page's tree.
 */
const PENDING = '[data-page-hydrated]:not([data-ready="true"])';

/**
 * Marks the document once React has hydrated it and every streamed page has been revealed and
 * hydrated. Browser tests wait for this mark before an action or layout read, so a click or key
 * press that arrives while the page is still streaming or hydrating is not silently lost, and a
 * test that rewrites dates in the DOM does so after React's comparison. Extension and fixture pages
 * have no mark.
 */
export function HydrationMark() {
  useEffect(() => {
    const mark = () => {
      document.documentElement.dataset.hydrated = 'true';
    };
    const ready = () => !document.querySelector(STAGED) && !document.querySelector(PENDING);
    const observer = new MutationObserver(() => {
      if (!ready()) return;
      observer.disconnect();
      mark();
    });
    const start = () => {
      if (ready()) {
        mark();
        return;
      }
      // A streamed page's hidden staging div or page marker can arrive after the first shell
      // scripts run, so keep watching until both are revealed and ready.
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'id', 'data-ready'],
      });
    };
    // Hydration can start while the HTML stream is still arriving; wait for the parse to finish
    // before trusting that no staged page or page marker is coming.
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
    return () => {
      window.removeEventListener('load', start);
      observer.disconnect();
    };
  }, []);
  return null;
}

/** Put at the end of a page so HydrationMark waits for that page's client components to hydrate. */
export function PageHydration() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (marker.current) marker.current.dataset.ready = 'true';
  }, []);
  return <span ref={marker} hidden data-page-hydrated />;
}
