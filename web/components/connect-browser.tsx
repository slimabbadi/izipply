'use client';

import { launch } from '@shared/tasks';
import { Icon } from '@shared-ui/icons';
import { CONNECTION_CONNECT } from '@shared/vocab';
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
  const [copied, setCopied] = useState<string>();
  const [copyFailed, setCopyFailed] = useState<string>();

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
  const copyOk = !!created && copied === created.id;
  const copyError = !!created && copyFailed === created.id;

  async function copyCode() {
    if (!created) return;
    setCopyFailed(undefined);
    try {
      await navigator.clipboard.writeText(created.code);
      setCopied(created.id);
    } catch (error) {
      console.error('izipply: could not copy the one-time code', error);
      setCopyFailed(created.id);
    }
  }

  return (
    <form action={create}>
      <div className="setting-body">
        <h2 id="connect-h">{CONNECTION_CONNECT}</h2>
        <p>
          Install the extension, choose Connect your server, then enter this address and a one-time code. The code works
          once and stops working after 10 minutes.
        </p>
        <label className="field">
          <span>Device name</span>
          <input type="text" name="name" defaultValue={created?.deviceName ?? 'My browser'} maxLength={80} required disabled={pending} />
        </label>
        {pending && (
          <div className={styles.progress} role="status" data-state="loading">
            <span className={styles.spinner} aria-hidden="true" />
            <div>
              <p className={styles.progressTitle}>{created ? 'Creating a new one-time code…' : 'Creating your one-time code…'}</p>
              <p className={styles.progressNote}>This only takes a moment.</p>
            </div>
          </div>
        )}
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
            <div className={styles.copyRow}>
              <button
                type="button"
                className="btn"
                disabled={pending || ended || state === 'connected'}
                onClick={() => launch('copying the one-time code', copyCode)}
              >
                {copyOk ? <Icon name="check" size={14} /> : null}
                {copyOk ? 'Copied' : 'Copy code'}
              </button>
              {copyOk && (
                <p className={styles.copyDone} role="status">
                  <Icon name="check" size={14} />
                  Code copied. Paste it in the extension.
                </p>
              )}
            </div>
            {copyError && (
              <p className="problem" role="alert">Couldn’t copy the code. Select it and copy it instead.</p>
            )}
            {state === 'waiting' && !pending && (
              <div className={styles.progress} role="status" data-state="loading">
                <span className={styles.spinner} aria-hidden="true" />
                <div>
                  <p className={styles.progressTitle}>Waiting for your browser</p>
                  <p className={styles.progressNote}>
                    Valid until {clockTime(new Date(created.expiresAt))}. Keep this page open; it updates when a browser connects.
                  </p>
                </div>
              </div>
            )}
            {state === 'connected' && view?.state === 'connected' && (
              <div className={styles.success} role="status" data-state="success">
                <span className={styles.badge} aria-hidden="true"><Icon name="check" size={18} /></span>
                <div>
                  <p className={styles.successTitle}>{`${view.deviceName} connected`}</p>
                  <p className={styles.successNote}>
                    Next step: open the extension in that browser. It now syncs with this server.
                  </p>
                </div>
              </div>
            )}
            {ended && (
              <p role="status" className={`status ${styles.attention}`}>
                {state === 'expired' && 'This code expired. Create a new one.'}
                {state === 'locked' && 'Too many wrong tries ended this code. Create a new one.'}
              </p>
            )}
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
