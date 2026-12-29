'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import styles from './scout-frame.module.css';

const PATIENCE = 10_000;

/**
 * The owner's Scout website inside izipply. The browser doesn't say whether a page of another site loaded, so
 * Scout reports itself with one message. Without it in time, this says what to check instead of staying blank.
 */
export function ScoutFrame({ origin }: { origin: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'asking' | 'there' | 'away'>('asking');
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow || event.data !== 'scout:ready') return;
      clearTimeout(timer);
      setState('there');
    };
    const timer = setTimeout(() => setState('away'), PATIENCE);
    addEventListener('message', heard);
    // Set here, not in the markup, so Scout can't answer before anyone listens.
    frame.current!.src = `${origin}/`;
    return () => {
      clearTimeout(timer);
      removeEventListener('message', heard);
    };
  }, [origin, attempt]);

  return (
    <div className={styles.scout}>
      <h1 className="sr-only">Scout</h1>
      {state === 'asking' && <p className={`hint ${styles.note}`} role="status">Opening Scout on your computer…</p>}
      {state === 'away' ? (
        <section className={`empty ${styles.note}`}>
          <p role="alert">Scout didn’t answer.</p>
          <p className="hint">It runs on your own computer. Check that the computer is on and that this device is connected to Tailscale. Your applications are safe there.</p>
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => { setState('asking'); setAttempt(attempt + 1); }}>Try again</Button>
            <Button asChild><a href={origin} target="_blank" rel="noreferrer">Open Scout in a new tab</a></Button>
          </div>
        </section>
      ) : <iframe key={attempt} ref={frame} title="Scout" className={styles.frame} data-ready={state === 'there'} />}
    </div>
  );
}
