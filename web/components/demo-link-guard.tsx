'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Icon } from '@shared-ui/icons';
import styles from './demo-link-guard.module.css';

/** How long the demo's redirect pill stays on screen. */
export const DEMO_LINK_NOTICE_MS = 1800;

interface Notice {
  id: number;
  host: string;
  /** Click coordinates; null puts the pill in the top-right corner for keyboard activation. */
  point: { x: number; y: number } | null;
}

const hostOf = (anchor: HTMLAnchorElement): string | null => {
  if (anchor.closest('[data-allow-external]') || anchor.hasAttribute('download')) return null;
  const raw = anchor.getAttribute('href');
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin === window.location.origin) return null;
  return url.hostname.replace(/^www\./, '') || url.host;
};

/**
 * Keeps demo visitors inside the demo: external http(s) links in `scope` (the document by
 * default) are prevented and answered with a small redirect pill near the cursor. Internal
 * routes, non-http links and anything marked `data-allow-external` keep navigating normally.
 */
export function DemoLinkGuard({ scope }: { scope?: RefObject<HTMLElement | null> }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const sequence = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const source = event.target;
      if (!(source instanceof Element)) return;
      const anchor = source.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const host = hostOf(anchor);
      if (!host) return;
      event.preventDefault();
      sequence.current += 1;
      const point = event.clientX === 0 && event.clientY === 0
        ? null
        : {
          x: Math.max(8, Math.min(event.clientX + 12, Math.max(8, window.innerWidth - 292))),
          y: Math.max(8, Math.min(event.clientY + 14, Math.max(8, window.innerHeight - 48))),
        };
      setNotice({ id: sequence.current, host, point });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNotice(null), DEMO_LINK_NOTICE_MS);
    };
    if (scope) {
      const element = scope.current;
      if (!element) return;
      element.addEventListener('click', handleClick);
      return () => element.removeEventListener('click', handleClick);
    }
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [scope]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <div className={styles.layer} role="status" aria-live="polite" aria-atomic="true">
      {notice && (
        <div
          key={notice.id}
          className={styles.pill}
          data-placement={notice.point ? 'pointer' : 'corner'}
          style={notice.point ? { left: notice.point.x, top: notice.point.y } : undefined}
        >
          <span className={styles.glyph} aria-hidden="true"><Icon name="external" size={12} /></span>
          <span className={styles.copy}>
            <span className={styles.prefix}>Opened</span>
            <span className={styles.host}>{notice.host}</span>
            <span className={styles.kind}>(demo)</span>
          </span>
        </div>
      )}
    </div>
  );
}
