'use client';

import { useEffect, useRef, useState } from 'react';
import { toAccent } from '@shared/accent';
import { NAV_DESK, NAV_DESK_V2 } from '@shared/vocab';
import { Button } from '@/components/ui/button';
import styles from './scout-frame.module.css';

const PATIENCE = 10_000;

/**
 * The owner's Scout website inside izipply. The browser doesn't say whether a page of another site loaded, so
 * Scout reports itself with one message on every page it opens. Without it in time, this says what to check instead
 * of staying blank. The answer names the owner's accent theme, so Scout wears the same colour.
 */
export function ScoutFrame({ origin, view = 'desk' }: { origin: string; view?: 'desk' | 'flow' }) {
  const title = view === 'flow' ? NAV_DESK_V2 : NAV_DESK;
  const href = view === 'flow' ? `${origin}/workspace` : origin;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'asking' | 'there' | 'away'>('asking');
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow || event.data !== 'scout:ready') return;
      clearTimeout(timer);
      setState('there');
      frame.current?.contentWindow?.postMessage(`izipply:accent:${toAccent(document.documentElement.dataset.accent)}`, origin);
    };
    const timer = setTimeout(() => setState('away'), PATIENCE);
    addEventListener('message', heard);
    // Set here, not in the markup, so Scout can't answer before anyone listens.
    frame.current!.src = href;
    return () => {
      clearTimeout(timer);
      removeEventListener('message', heard);
    };
  }, [href, origin, attempt]);

  return (
    <div className={styles.scout}>
      <h1 className="sr-only">{title}</h1>
      {state === 'asking' && <p className={`hint ${styles.note}`} role="status">Opening {title} on your computer…</p>}
      {state === 'away' ? (
        <section className={`empty ${styles.note}`}>
          <p role="alert">{title} didn’t answer.</p>
          <p className="hint">It runs on your own computer. Check that the computer is on and that this device is connected to Tailscale. Your applications are safe there.</p>
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => { setState('asking'); setAttempt(attempt + 1); }}>Try again</Button>
            <Button asChild><a href={href} target="_blank" rel="noreferrer">Open {title} in a new tab</a></Button>
          </div>
        </section>
      ) : <iframe key={attempt} ref={frame} title={title} className={styles.frame} data-ready={state === 'there'} />}
    </div>
  );
}
