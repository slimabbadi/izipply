'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { hasViewParams, loadSessionView, readListView, saveSessionView, writeListView } from '@shared/list-view';
import type { ViewStorage } from '@shared/list-view';
import { readStorage, removeStorage, writeStorage } from '@shared/safe-storage';
import type { UpdateView } from '@shared-ui/ListControls';

const VIEW_CHANGED = 'jobfill:list-view';
let pendingMutations = 0;

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener(VIEW_CHANGED, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(VIEW_CHANGED, listener);
  };
}

const currentQuery = () => location.search.slice(1);
const mutationPending = () => pendingMutations > 0;
const notify = () => window.dispatchEvent(new Event(VIEW_CHANGED));

// Session storage through safe-storage, so blocked or full storage leaves the list alone.
const sessionStore: ViewStorage = {
  getItem: (key) => readStorage('session', key),
  setItem: (key, value) => { writeStorage('session', key, value); },
  removeItem: (key) => removeStorage('session', key),
};

// Next gives history updates priority over in-flight server actions.
export async function duringListMutation(task: () => Promise<void>): Promise<void> {
  if (++pendingMutations === 1) notify();
  try {
    await task();
  } finally {
    if (--pendingMutations === 0) notify();
  }
}

/** A link that brings its own search is remembered as it stands; otherwise the saved one comes back. */
function restoreView(key: string, prefix: string): void {
  const url = new URL(location.href);
  if (hasViewParams(url.searchParams, prefix)) {
    saveSessionView(sessionStore, key, readListView(url.searchParams, prefix), prefix);
    return;
  }
  const saved = loadSessionView(sessionStore, key, prefix);
  if (!saved) return;
  writeListView(url.searchParams, saved, prefix);
  window.history.replaceState(null, '', url);
  notify();
}

function useListViewState(prefix: string, key: string, query: string) {
  const busy = useSyncExternalStore(subscribe, mutationPending, () => false);
  const view = readListView(new URLSearchParams(query), prefix);
  const restoring = useRef(false);
  // True once the saved search is back: until then what is drawn may not be what stays on screen.
  const [restored, setRestored] = useState(false);

  // A search left earlier in this session comes back when the list opens without one of its own,
  // so a detour to a job does not lose it. Kept in session storage: closing the tab forgets it.
  useEffect(() => {
    if (restoring.current) return;
    restoring.current = true;
    restoreView(key, prefix);
    setRestored(true);
  }, [key, prefix]);

  // Every change of the address is kept, including Back and Forward and a live refresh, because
  // the stored search must match what is on screen — a search undone with Back stays undone.
  useEffect(() => {
    const remember = () => {
      saveSessionView(sessionStore, key, readListView(new URLSearchParams(location.search.slice(1)), prefix), prefix);
    };
    window.addEventListener('popstate', remember);
    window.addEventListener(VIEW_CHANGED, remember);
    return () => {
      window.removeEventListener('popstate', remember);
      window.removeEventListener(VIEW_CHANGED, remember);
    };
  }, [key, prefix]);

  const update: UpdateView = (patch) => {
    const url = new URL(location.href);
    const before = url.search;
    writeListView(url.searchParams, { ...readListView(url.searchParams, prefix), ...patch }, prefix);
    if (url.search !== before) {
      window.history.pushState(null, '', url);
      notify();
    }
  };
  return { view, update, busy, restored };
}

/**
 * One list's view, kept in the URL. `prefix` scopes the URL params; `key` names this list for
 * session storage, so two lists of the same kind (each job's timeline) do not share a search.
 */
export function useListView(prefix = '', key = prefix) {
  const params = useSearchParams();
  const query = useSyncExternalStore(subscribe, currentQuery, () => params.toString());
  return useListViewState(prefix, key, query);
}

/**
 * Same view state for a list rendered on a static or ISR page. The server snapshot is the
 * default view rather than a request query, so `useSearchParams` does not opt the route out of
 * static caching; the browser still reads and updates the address after hydration.
 */
export function useStaticListView(prefix = '', key = prefix) {
  const query = useSyncExternalStore(subscribe, currentQuery, () => '');
  return useListViewState(prefix, key, query);
}
