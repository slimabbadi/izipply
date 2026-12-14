import { CONNECTION_COPY } from '@/lib/connection-copy';
import { useState } from 'react';
import { sendToExtension } from '@/lib/messaging';
import { launch } from '@/lib/tasks';
import { Lockup } from '@/ui/brand';

/** Where a new install goes next: the profile is what fills forms, whichever choice was made. */
const next = () => {
  location.hash = 'profile';
};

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
      <p>Fill application forms from details you save once, and keep track of every job you apply to. Where should your job list live?</p>

      <section className="setting" aria-labelledby="welcome-local-h">
        <div className="setting-body">
          <h2 id="welcome-local-h">Use locally</h2>
          <p>Your jobs, profile and saved answers stay in this browser. You can connect a server later, in Backup and settings.</p>
        </div>
        <div className="setting-foot">
          <button className={connecting ? 'btn' : 'btn primary'} type="button" onClick={next}>Use locally</button>
        </div>
      </section>

      <section className="setting" aria-labelledby="welcome-server-h">
        <form onSubmit={(event) => {
          event.preventDefault();
          launch('connecting to the server', connect);
        }}>
          <div className="setting-body">
            <h2 id="welcome-server-h">Connect your server</h2>
            <p>Share your job list with your own izipply server. Your profile, files and saved answers stay in this browser.</p>
            {connecting && (
              <>
                <p>On your server, open Settings and choose {CONNECTION_COPY.connect}. Enter the address and code it shows.</p>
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
                <p className="hint">Have a device token instead? Paste it under <a href="#settings">Backup and settings</a>.</p>
              </>
            )}
          </div>
          <div className="setting-foot">
            {connecting
              ? <button className="btn primary" type="submit" disabled={busy || !url || !code}>{busy ? 'Connecting…' : 'Connect'}</button>
              : <button className="btn" type="button" aria-expanded={false} onClick={() => setConnecting(true)}>Connect your server</button>}
          </div>
        </form>
      </section>
    </main>
  );
}
