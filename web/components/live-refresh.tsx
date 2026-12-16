'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { launch } from '@shared/tasks';
import { checkDesktopNotifications } from '@/lib/browser-notifications';

/** Refreshes the page when new mail is filed, without a reload, and checks desktop notifications. */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    // EventSource reconnects by itself after a dropped connection.
    const events = new EventSource('/api/events');
    events.onmessage = () => {
      router.refresh();
      launch('checking desktop notifications', () => checkDesktopNotifications());
    };
    return () => events.close();
  }, [router]);
  // The first fetch on a visit marks what is already waiting as known; a backlog is not news.
  useEffect(() => {
    launch('checking desktop notifications', () => checkDesktopNotifications({ baseline: true }));
  }, []);
  return null;
}
