import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { readWaitingNotifications, WAITING_KEY } from '@/lib/notifications-state';
import type { WaitingNotifications } from '@/lib/notifications-state';
import { logFailure } from '@/lib/tasks';

const EMPTY: WaitingNotifications = { url: '', generation: '', events: [], total: 0 };

/** The waiting mail the background last fetched, kept live while a page is open. */
export function useWaitingNotifications(): WaitingNotifications {
  const [waiting, setWaiting] = useState<WaitingNotifications>(EMPTY);
  useEffect(() => {
    let alive = true;
    const load = () => {
      readWaitingNotifications()
        .then((next) => { if (alive) setWaiting(next ?? EMPTY); })
        .catch(logFailure('reading waiting notifications'));
    };
    load();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && WAITING_KEY in changes) load();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return waiting;
}
