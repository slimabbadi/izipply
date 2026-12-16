'use client';

import { useEffect } from 'react';

/**
 * React streams a page that suspends under loading.tsx into a hidden staging div (ids `S:n`) and
 * reveals it a tick after the load event. While one of those is present the shell is already
 * hydrated, so marking the page before the reveal lets a layout read measure the hidden node
 * (it has text but no client rects).
 */
const STAGED = '[hidden][id^="S:"]';

/**
 * Marks the document once React has hydrated it and every streamed page has been revealed. Browser
 * tests wait for this mark before an action or layout read, so a click or key press that arrives
 * while the page is still streaming or hydrating is not silently lost. Extension and fixture pages
 * have no mark.
 */
export function HydrationMark() {
  useEffect(() => {
    const mark = () => {
      document.documentElement.dataset.hydrated = 'true';
    };
    if (!document.querySelector(STAGED)) {
      mark();
      return;
    }
    const observer = new MutationObserver(() => {
      if (document.querySelector(STAGED)) return;
      observer.disconnect();
      mark();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'id'] });
    return () => observer.disconnect();
  }, []);
  return null;
}
