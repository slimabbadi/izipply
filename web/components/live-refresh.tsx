'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { launch } from '@shared/tasks';
import { checkDesktopNotifications } from '@/lib/browser-notifications';

export const LIVE_REFRESH_DELAY_MS = 500;

/** Refreshes the page when new mail is filed, without a reload, and checks desktop notifications. */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    // EventSource reconnects by itself after a dropped connection.
    const events = new EventSource('/api/events');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const refreshVisible = () => {
      if (document.visibilityState === 'hidden') {
        pending = true;
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (document.visibilityState === 'hidden') {
          pending = true;
          return;
        }
        router.refresh();
      }, LIVE_REFRESH_DELAY_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return;
      if (!pending) return;
      pending = false;
      refreshVisible();
    };
    events.onmessage = () => {
      refreshVisible();
      launch('checking desktop notifications', () => checkDesktopNotifications());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      events.close();
    };
  }, [router]);
  // The first fetch on a visit marks what is already waiting as known; a backlog is not news.
  useEffect(() => {
    launch('checking desktop notifications', () => checkDesktopNotifications({ baseline: true }));
  }, []);
  return null;
}
