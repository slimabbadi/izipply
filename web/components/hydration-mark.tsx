'use client';

import { useEffect } from 'react';

/**
 * Marks the document once React has hydrated it. Browser tests wait for this mark before an action, so
 * a click or key press that arrives while the page is still streaming or hydrating is not silently lost.
 */
export function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return null;
}
