import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { sendToTab } from '@/lib/messaging';
import { launch } from '@/lib/tasks';
import type { FormInfo, PageInfo } from '@/lib/types';

export interface PageSnapshot {
  page: PageInfo | null;
  form: FormInfo | null;
  loading: boolean;
  unreachable: boolean;
  /** Reads the page and its form again; used after an action changes the page or the store. */
  reload: () => void;
}

/**
 * Reads what izipply sees on a tab. The popup follows the active tab; the side panel passes the tab it follows
 * and a revision that changes on navigation. Form counts are asked for only when the page has a form.
 */
export function usePageSnapshot({ mode, tabId, revision = 0 }: {
  mode: 'popup' | 'sidepanel';
  tabId?: number | null;
  revision?: number;
}): PageSnapshot {
  const [page, setPage] = useState<PageInfo | null>(null);
  const [form, setForm] = useState<FormInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);
  const [token, setToken] = useState(0);
  const generation = useRef(0);
  const sidePanel = mode === 'sidepanel';
  const shown = useRef<string>(undefined);

  useEffect(() => {
    const gen = ++generation.current;
    // Reading the same page again keeps what is shown until the answer arrives.
    const place = `${tabId}|${revision}`;
    if (shown.current !== place) {
      shown.current = place;
      setPage(null);
      setForm(null);
      setUnreachable(false);
      setLoading(true);
    }
    if (sidePanel && tabId === undefined) {
      return () => {
        if (generation.current === gen) generation.current++;
      };
    }
    if (sidePanel && tabId === null) {
      setUnreachable(true);
      setLoading(false);
      return () => {
        if (generation.current === gen) generation.current++;
      };
    }
    launch('reading the page', async () => {
      try {
        let id: number | null | undefined;
        if (sidePanel) id = tabId;
        else {
          const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
          id = tab?.id;
        }
        if (gen !== generation.current) return;
        if (id == null) {
          setUnreachable(true);
          setLoading(false);
          return;
        }
        const info = await sendToTab<PageInfo | undefined>(id, { type: 'page-info' }, 0);
        if (gen !== generation.current) return;
        setPage(info ?? null);
        setUnreachable(false);
        setLoading(false);
        if (!info?.hasForm) {
          setForm(null);
          return;
        }
        try {
          const formInfo = await sendToTab<FormInfo | undefined>(id, { type: 'form-info' });
          if (gen !== generation.current) return;
          setForm(typeof formInfo?.fields === 'number' ? formInfo : null);
        } catch (error) {
          if (gen === generation.current) console.warn('izipply: couldn’t count the form fields', error);
        }
      } catch {
        if (gen !== generation.current) return;
        setPage(null);
        setForm(null);
        setUnreachable(true);
        setLoading(false);
      }
    });
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate in-flight page reads when this tab changes
      if (generation.current === gen) generation.current++;
    };
  }, [sidePanel, tabId, revision, token]);

  const reload = useCallback(() => setToken((value) => value + 1), []);
  return { page, form, loading, unreachable, reload };
}
