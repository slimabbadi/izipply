import { CONNECTION_CONNECT } from '@/lib/vocab';
import { useState } from 'react';
import { sendToExtension } from '@/lib/messaging';
import { launch } from '@/lib/tasks';
import { Icon } from '@/ui/icons';
import { Lockup } from '@/ui/brand';

/** Where a new install goes next: the profile is what fills forms, whichever choice was made. */
const next = () => {
  location.hash = 'profile';
};

const LOCAL_BENEFITS = [
  'Works offline',
  'Stays in this browser',
  'Connect later in Settings',
];

const SERVER_BENEFITS = [
  'Syncs across browsers',
  'Read replies on the web',
  'Profile, résumé stay local',
];

/** Opened once, on install. "Use locally" asks for nothing; "Connect your server" takes the address and a one-time code. */
export function Welcome() {
  const [connecting, setConnecting] = useState(false);
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function connect() {
    setError('');
    setBusy(true);
    try {
      const result = await sendToExtension<{ ok: boolean; error?: string } | undefined>({ type: 'sync-pair', url, code });
      if (!result?.ok) {
        setError(result?.error ?? 'This browser couldn’t connect. Try again.');
        return;
      }
      next();
    } catch (failure) {
      console.error('izipply: pairing failed', failure);
      setError('This browser couldn’t connect. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="welcome">
      <div className="wordmark">
        <Lockup />
        <span className="sr-only">izipply</span>
      </div>
      <h1>Welcome to izipply</h1>
      <p>Fill forms from details you save once. Choose where your job list lives; change this anytime in Settings.</p>

      <div className="welcome-choices">
        <section className="setting" aria-labelledby="welcome-local-h">
          <div className="setting-body">
            <h2 id="welcome-local-h">Use locally</h2>
            <p>No account needed. Your jobs, profile and saved answers stay in this browser.</p>
            <ul className="welcome-benefits">
              {LOCAL_BENEFITS.map((benefit) => (
                <li key={benefit}><Icon name="check" size={14} /><span>{benefit}</span></li>
              ))}
            </ul>
          </div>
          <div className="setting-foot">
            <button className={connecting ? 'btn' : 'btn primary'} type="button" onClick={next}>Use locally</button>
          </div>
        </section>

        <section className="setting" aria-labelledby="welcome-server-h" data-open={connecting || undefined}>
          <form onSubmit={(event) => {
            event.preventDefault();
            launch('connecting to the server', connect);
          }}>
            <div className="setting-body">
              <h2 id="welcome-server-h">Connect your server</h2>
              <p>Your job list syncs with your own server. Profile, résumé and saved answers stay local.</p>
              {connecting ? (
                <>
                  <p className="hint">On your server, open Settings and choose {CONNECTION_CONNECT}. Enter the address and code it shows.</p>
                  <label className="field">
                    <span>Server URL</span>
                    <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://jobs.example.com" required autoFocus />
                  </label>
                  <label className="field">
                    <span>One-time code</span>
                    <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16}
                      value={code} onChange={(event) => setCode(event.target.value)} placeholder="ABCD-2345" required />
                  </label>
                  {error && <p className="form-message" role="alert">{error}</p>}
                  <p className="hint">Have a device token instead? Paste it under <a href="#settings">Settings</a>.</p>
                </>
              ) : (
                <ul className="welcome-benefits">
                  {SERVER_BENEFITS.map((benefit) => (
                    <li key={benefit}><Icon name="check" size={14} /><span>{benefit}</span></li>
                  ))}
                </ul>
              )}
            </div>
            <div className="setting-foot">
              {connecting
                ? <button className="btn primary" type="submit" disabled={busy || !url || !code}>{busy ? 'Connecting…' : 'Connect'}</button>
                : <button className="btn" type="button" aria-expanded={false} onClick={() => setConnecting(true)}>Connect your server</button>}
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
