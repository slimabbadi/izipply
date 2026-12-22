'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SEEN_KEY, SHOWN_KEY, eventKey, readKeys, step, summary, writeKeys } from '@/lib/whats-new';

// readKeys and writeKeys catch the throw to tell blocked storage from empty storage, so they take the area itself.
// eslint-disable-next-line jobfill/no-direct-storage -- see above; safe-storage can't report "blocked" apart from "empty"
const local = () => localStorage;
// eslint-disable-next-line jobfill/no-direct-storage -- see above
const session = () => sessionStorage;

interface News {
  shown: ReadonlySet<string>;
  revealed: ReadonlySet<string>;
}

const NONE: News = { shown: new Set(), revealed: new Set() };
const NewsContext = createContext<News>(NONE);

/** Whether a row's mail came in since the last visit, and whether it is only just being shown. */
export function useNewMail(...ids: string[]) {
  const { shown, revealed } = useContext(NewsContext);
  const keys = ids.map(eventKey);
  return { isNew: keys.some((key) => shown.has(key)), arrived: keys.some((key) => revealed.has(key)) };
}

/**
 * Marks the mail that arrived since the last visit, on its own row, so news never needs a list of its
 * own. A reload keeps the marks for this tab without replaying them. What counts as seen lives in this
 * browser; nothing here writes to the server or changes any review.
 */
export function NewMail({ replies, found, children }: { replies: string[]; found: string[]; children: React.ReactNode }) {
  const signature = [...replies, ...found].join(' ');
  const latest = useRef<string[]>([]);
  latest.current = [...replies, ...found].map(eventKey);
  const [news, setNews] = useState(NONE);

  const sync = useCallback(() => {
    const seen = readKeys(local, SEEN_KEY);
    // Without storage every visit would look like the first, so nothing is ever new.
    if (seen === undefined) return;
    const next = step(latest.current, seen, readKeys(session, SHOWN_KEY) ?? [], document.visibilityState === 'visible');
    if (next.seen && !writeKeys(local, SEEN_KEY, next.seen)) return;
    writeKeys(session, SHOWN_KEY, next.shown);
    setNews((was) => ({
      shown: new Set(next.shown),
      revealed: next.revealed.length ? new Set(next.revealed) : was.revealed,
    }));
  }, []);

  // New props come from a reload, or from the live refresh when the worker files new mail.
  useEffect(sync, [signature, sync]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [sync]);

  const said = useMemo(() => {
    const count = (ids: string[]) => ids.filter((id) => news.revealed.has(eventKey(id))).length;
    const [newReplies, newFound] = [count(replies), count(found)];
    return newReplies || newFound ? `New since your last visit: ${summary(newReplies, newFound)}` : '';
  }, [news, replies, found]);

  return (
    <NewsContext value={news}>
      <p role="status" className="sr-only">{said}</p>
      {children}
    </NewsContext>
  );
}
