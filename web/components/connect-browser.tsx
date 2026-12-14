'use client';

import { CONNECTION_COPY } from '@shared/connection-copy';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { createPairingCodeAction, pairingStatusAction } from '@/lib/actions';
import type { PairingView } from '@/lib/actions';
import { clockTime } from '@/lib/dates';
import styles from './connect-browser.module.css';

const POLL_MS = 2000;

/** Shows the address and a one-time code for the extension, and says when a browser has used it. */
export function ConnectBrowser() {
  const router = useRouter();
  const [result, create, pending] = useActionState(createPairingCodeAction, null);
  const created = result && 'code' in result ? result : undefined;
  const [seen, setSeen] = useState<{ id: string; view: PairingView }>();
  const [pollFailed, setPollFailed] = useState<string>();

  useEffect(() => {
    if (!created) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      pairingStatusAction(created.id).then((view) => {
        if (stopped) return;
        setSeen({ id: created.id, view });
        setPollFailed(undefined);
        if (view.state === 'waiting') timer = setTimeout(poll, POLL_MS);
        // The new device token belongs in the list below.
        else if (view.state === 'connected') router.refresh();
      }).catch((error: unknown) => {
        console.error('izipply: could not check the pairing code', error);
        if (stopped) return;
        setPollFailed(created.id);
        timer = setTimeout(poll, POLL_MS * 5);
      });
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [created, router]);

  const view = created && seen?.id === created.id ? seen.view : undefined;
  const state = view?.state ?? 'waiting';
  const ended = state === 'expired' || state === 'locked';

  return (
    <form action={create}>
      <div className="setting-body">
        <h2 id="connect-h">{CONNECTION_COPY.connect}</h2>
        <p>
          Install the extension, choose Connect your server, then enter this address and a one-time code. The code works
          once and stops working after 10 minutes.
        </p>
        <label className="field">
          <span>Device name</span>
          <input type="text" name="name" defaultValue={created?.deviceName ?? 'My browser'} maxLength={80} required />
        </label>
        {created && (
          <div className={styles.pair}>
            <dl>
              <div>
                <dt>Server address</dt>
                <dd><code className={styles.address}>{created.address || 'The address in your browser’s address bar'}</code></dd>
              </div>
              <div>
                <dt>One-time code</dt>
                <dd>
                  <span
                    className={`${styles.code} ${state === 'connected' || ended ? styles.dead : ''}`}
                    role="img"
                    aria-label={`One-time code ${created.code.replace('-', '').split('').join(' ')}`}
                  >
                    {created.code}
                  </span>
                </dd>
              </div>
            </dl>
            <p role="status" className={`status ${state === 'connected' ? 's-offer' : ended ? styles.attention : styles.neutral}`}>
              {state === 'connected' && view?.state === 'connected' && `${view.deviceName} connected`}
              {state === 'waiting' && `Waiting for your browser. Valid until ${clockTime(new Date(created.expiresAt))}.`}
              {state === 'expired' && 'This code expired. Create a new one.'}
              {state === 'locked' && 'Too many wrong tries ended this code. Create a new one.'}
            </p>
            {pollFailed === created.id && state === 'waiting' && (
              <p className="problem" role="alert">Couldn’t check whether your browser connected. Retrying.</p>
            )}
          </div>
        )}
        {result && 'message' in result && <p className="problem" role="alert">{result.message}</p>}
      </div>
      <div className="setting-foot">
        <button type="submit" className="btn primary" disabled={pending}>
          {pending ? 'Creating…' : created ? 'Create a new code' : 'Create code'}
        </button>
      </div>
    </form>
  );
}
