'use client';

import { useSyncExternalStore } from 'react';
import { readJobLayout, writeJobLayout } from '@/lib/job-layout';
import type { JobLayout } from '@/lib/job-layout';

const listeners = new Set<() => void>();
/** The choice when storage is blocked, so the toggle still works until the page closes. */
let unsaved: JobLayout | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  const fromOtherTab = () => {
    unsaved = null;
    listener();
  };
  window.addEventListener('storage', fromOtherTab);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', fromOtherTab);
  };
}

/**
 * Board or List for the jobs page, kept in this browser's storage and never sent anywhere. The server and
 * the first client render draw the board, then the saved choice takes over.
 */
export function useJobLayout(): { layout: JobLayout; setLayout: (layout: JobLayout) => void } {
  const layout = useSyncExternalStore<JobLayout>(subscribe, () => unsaved ?? readJobLayout(), () => 'board');
  const setLayout = (next: JobLayout) => {
    unsaved = writeJobLayout(next) ? null : next;
    for (const listener of listeners) listener();
  };
  return { layout, setLayout };
}
