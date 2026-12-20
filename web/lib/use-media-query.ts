'use client';

import { useCallback, useSyncExternalStore } from 'react';

const serverSnapshot = () => false;

/** Whether a CSS media query matches. False until the browser has said, so the first paint matches the server's. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener('change', listener);
    return () => list.removeEventListener('change', listener);
  }, [query]);
  const getSnapshot = useCallback(() => window.matchMedia(query).matches, [query]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}
