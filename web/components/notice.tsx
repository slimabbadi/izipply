'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/** A failure passes `{ failed: true }` and stays up until it's dismissed. */
type Show = (text: string, undo?: () => void, options?: { failed?: boolean }) => void;

const NoticeContext = createContext<Show>(() => undefined);
const ClearContext = createContext<() => void>(() => undefined);

/** Says what just happened, with an Undo when there is one. Reaches every page, so one toast is ever up. */
export const useNotice = () => useContext(NoticeContext);

/** Drops the toast about the page just left. A failure stays until it's dismissed. */
export const useClearNotice = () => useContext(ClearContext);

const SHOWN_FOR = 10_000;

export function NoticeProvider({ children }: { children: React.ReactNode }) {
  const [notice, setNotice] = useState<{ text: string; undo?: () => void; failed?: boolean } | null>(null);
  const show = useCallback<Show>((text, undo, options) => setNotice({ text, undo, failed: options?.failed }), []);
  const clear = useCallback(() => setNotice((now) => (now?.failed ? now : null)), []);

  // The toast's buttons go away when pressed, so the keyboard focus returns to where it came from.
  const cameFrom = useRef<HTMLElement | null>(null);
  const giveBack = () => {
    const before = cameFrom.current;
    const target = before?.isConnected && before !== document.body
      ? before : document.querySelector<HTMLElement>('main h1');
    if (!target) return;
    if (!target.matches('a, button, input, select, textarea')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  };

  useEffect(() => {
    // A failure stays until it's dismissed, and so does an Undo, so neither can vanish before it's used (WCAG 2.2.1).
    if (!notice || notice.failed || notice.undo) return;
    const timer = setTimeout(() => setNotice(null), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <NoticeContext value={show}>
      <ClearContext value={clear}>{children}</ClearContext>
      <div role="status" className="toast-area">
        {notice && (
          <div
            className="toast"
            onFocus={(event) => {
              const from = event.relatedTarget;
              if (from instanceof Node && event.currentTarget.contains(from)) return;
              cameFrom.current = from instanceof HTMLElement ? from : null;
            }}
          >
            {notice.text}
            {notice.undo && (
              <button
                type="button"
                onClick={() => {
                  giveBack();
                  setNotice(null);
                  notice.undo?.();
                }}
              >
                Undo
              </button>
            )}
            {(notice.failed || notice.undo) && (
              <button type="button" onClick={() => { giveBack(); setNotice(null); }}>
                Dismiss
              </button>
            )}
          </div>
        )}
      </div>
    </NoticeContext>
  );
}
