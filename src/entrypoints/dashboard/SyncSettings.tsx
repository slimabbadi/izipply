import { CONNECTION_CONNECT } from '@/lib/vocab';
import { launch } from '@/lib/tasks';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { SyncStatus } from '@/lib/sync-status';
import { sendToExtension } from '@/lib/messaging';
import { Icon } from '@/ui/icons';

export function SyncSettings() {
  const [status, setStatus] = useState<SyncStatus>();
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [paired, setPaired] = useState<string>();

  useEffect(() => {
    const load = () => sendToExtension<SyncStatus>({ type: 'sync-status' });
    const loadFailed = (error: unknown) => {
      console.error('izipply: could not load the sync status', error);
      setFailed(true);
      setMessage('Sync status couldn’t be loaded. Reload this page to try again.');
    };
    load().then((initial) => {
      setStatus(initial);
      setUrl(initial.url);
    }).catch(loadFailed);
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'syncState' in changes) load().then(setStatus).catch(loadFailed);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  async function act(type: 'sync-test' | 'sync-enable' | 'sync-pair' | 'sync-pause') {
    if ((type === 'sync-enable' || type === 'sync-pair') && status?.pending && URL.parse(url.trim())?.origin !== status.url &&
      !confirm('Switch servers? Pending changes will stop going to the old server. Your local jobs will merge with the new server.')) return;
    setMessage('');
    setFailed(false);
    setPaired(undefined);
    setPairing(type === 'sync-pair');
    setBusy(true);
    try {
      const result = await sendToExtension<{ ok: boolean; error?: string } | undefined>(
        type === 'sync-pair' ? { type, url, code } : { type, url, token },
      );
      if (!result?.ok) {
        setFailed(true);
        setMessage(result?.error ?? 'Sync settings couldn’t be updated. Try again.');
        return;
      }
      if (type === 'sync-test') setMessage('Connection works.');
      else {
        setToken('');
        setCode('');
        if (type === 'sync-pair') setPaired(url.trim());
      }
    } catch {
      setFailed(true);
      setMessage('Sync settings couldn’t be updated. Try again.');
    } finally {
      setBusy(false);
      setPairing(false);
    }
  }

  /** One manual run through the same backoff state as automatic sync; refused while one is in flight. */
  async function syncNow() {
    setMessage('');
    setFailed(false);
    setPaired(undefined);
    setBusy(true);
    try {
      const result = await sendToExtension<{ busy?: boolean; disabled?: boolean; waiting?: boolean; retryAt?: number; ok?: boolean; error?: string }>({ type: 'sync-now' });
      if (result?.busy) {
        setMessage('A sync is already running. It will finish on its own.');
      } else if (result?.disabled) {
        setMessage('Sync is off.');
      } else if (result?.waiting) {
        const time = result.retryAt
          ? new Date(result.retryAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
          : '';
        setMessage(time ? `Backoff is still counting down. Next try at ${time}.` : 'Backoff is still counting down. Try again shortly.');
      } else if (result?.ok) {
        setMessage('Synced.');
      } else {
        setFailed(true);
        setMessage(result?.error ?? 'Sync couldn’t finish. Try again.');
      }
    } catch (error) {
      console.error('izipply: Sync now failed to run', error);
      setFailed(true);
      setMessage('Sync couldn’t finish. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="setting sync-settings" aria-labelledby="sync-h">
      <form onSubmit={(event) => {
        event.preventDefault();
        // A code wins over a token typed beside it; the token is the way in for older servers.
        launch('turning on sync', () => act(code.trim() ? 'sync-pair' : 'sync-enable'));
      }}>
        <div className="setting-body">
          <h3 id="sync-h">Sync with your izipply server</h3>
          <p>Share your job list with your own server. Your profile, files and saved answers stay in this browser.</p>
          <label className="field">
            <span>Server URL</span>
            <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://jobs.example.com" required disabled={busy} />
          </label>
          <label className="field">
            <span>One-time code</span>
            <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16}
              value={code} onChange={(event) => setCode(event.target.value)} placeholder="ABCD-2345" disabled={busy} />
            <small>On your server, open Settings and choose {CONNECTION_CONNECT}. A code works once.</small>
          </label>
          <label className="field">
            <span>Device token</span>
            <input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)}
              placeholder={status?.enabled ? 'Keep current token' : undefined} disabled={busy} />
          </label>
          <p className="hint" role="status">
            {status?.enabled
              ? status.lastSync
                ? `Last synced ${new Date(status.lastSync).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
                : 'Waiting for the first sync.'
              : 'Sync is off.'}
            {!!status?.pending && ` ${status.pending} ${status.pending === 1 ? 'change' : 'changes'} waiting.`}
          </p>
          {pairing && busy && (
            <div className="pair-progress" role="status" data-state="loading">
              <span className="spinner" aria-hidden="true" />
              <div>
                <p className="pair-progress-title">Connecting to your server…</p>
                <p className="pair-progress-note">Checking the one-time code and turning on sync.</p>
              </div>
            </div>
          )}
          {paired && (
            <div className="pair-success" role="status" data-state="success">
              <span className="success-badge" aria-hidden="true"><Icon name="check" size={16} /></span>
              <div>
                <p className="pair-success-title">This browser is connected.</p>
                <p className="pair-success-note">Server: {paired}. Your jobs now sync with this server.</p>
              </div>
            </div>
          )}
          {status?.error && <p className="form-message" role="alert">{status.error}</p>}
          {message && <p className="form-message" role={failed ? 'alert' : 'status'}>{message}</p>}
        </div>
        <div className="setting-foot">
          {status?.enabled && <button className="btn quiet" type="button" disabled={busy} onClick={() => launch('turning off sync', () => act('sync-pause'))}>Turn off sync</button>}
          {status?.enabled && <button className="btn" type="button" disabled={busy} onClick={() => launch('syncing now', syncNow)}>Sync now</button>}
          <button className="btn" type="button" disabled={busy || !url || !!code.trim()} onClick={() => launch('testing the connection', () => act('sync-test'))}>Test connection</button>
          <button className="btn primary" type="submit" disabled={busy || !status}>{status?.enabled ? 'Update sync' : 'Turn on sync'}</button>
        </div>
      </form>
    </section>
  );
}
