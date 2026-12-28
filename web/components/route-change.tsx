'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useClearNotice } from '@/components/notice';

/**
 * What a new page inside the app needs that a full load gets for free: the last page's toast goes, and a keyboard
 * that lost its place with the old page lands on the new one instead of the top of the document.
 */
export function RouteChange() {
  const path = usePathname();
  const clear = useClearNotice();
  const shown = useRef(path);
  useEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    clear();
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('main')?.focus({ preventScroll: true });
  }, [path, clear]);
  return null;
}
