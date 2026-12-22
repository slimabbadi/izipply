import { CONNECTION_CONNECT } from '@/lib/vocab';
import { useEffect, useState } from 'react';
import { giveConsent } from '@/lib/consent';
import { sendToExtension } from '@/lib/messaging';
import { launch } from '@/lib/tasks';
import { Icon } from '@/ui/icons';
import { Lockup } from '@/ui/brand';

/** Where a new install goes next: the profile is what fills forms, whichever choice was made. */
const next = () => {
  location.hash = 'profile';
};

const PRIVACY_POLICY = 'https://github.com/slimabbadi/izipply/blob/master/PRIVACY.md';

/** What the two choices agree to. Keep it in step with PRIVACY.md. */
const DISCLOSURE = [
  ['Pages you open', 'izipply reads each page to see whether it is an application form or a job posting. It saves nothing about other pages. On LinkedIn it reads the listed jobs to show which ones are already on your list.'],
  ['Your details', 'It keeps the profile, résumé and answers you save here, including optional ones such as date of birth or disability status. It writes them into a form when you ask it to fill.'],
  ['Your applications', 'When you fill or send one, it adds the job with its link and posting text. When you send one, it saves your answers to use again. It skips questions it recognises as asking for passwords, bank details or ID numbers.'],
  ['Where it goes', 'Everything stays in this browser, plus an unencrypted weekly backup in your Downloads folder. Only your job list and colour theme sync, and only to a server you connect. Nothing goes to izipply’s developer.'],
] as const;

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

function benefits(items: string[]) {
  return (
    <ul className="welcome-benefits">
      {items.map((benefit) => (
        <li key={benefit}><Icon name="check" size={14} />{benefit}</li>
      ))}
    </ul>
  );
}

/** How long the connected confirmation stays before the Profile page opens. */
const ADVANCE_MS = 1000;

/**
 * Opened on install, and shown until the owner agrees. Either choice is the agreement to the disclosure above it:
 * one then asks for nothing, the other takes a server's address and a one-time code.
 */
export function Welcome() {
  const [connecting, setConnecting] = useState(false);
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [agreeError, setAgreeError] = useState('');
  const [connected, setConnected] = useState<string>();

  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(next, ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [connected]);

  async function agree(then: () => void) {
    setAgreeError('');
    try {
      await giveConsent();
      then();
    } catch (failure) {
      console.error('izipply: could not save the agreement', failure);
      setAgreeError('Couldn’t save your choice. Try again.');
    }
  }

  async function connect() {
    setError('');
    setConnected(undefined);
    setBusy(true);
    try {
      const result = await sendToExtension<{ ok: boolean; error?: string } | undefined>({ type: 'sync-pair', url, code });
      if (!result?.ok) {
        setError(result?.error ?? 'This browser couldn’t connect. Try again.');
        return;
      }
      setConnected(url.trim());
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

      <section className="setting" aria-labelledby="welcome-reads-h">
        <div className="setting-body">
          <h2 id="welcome-reads-h">What izipply reads and saves</h2>
          <dl className="welcome-reads">
            {DISCLOSURE.map(([term, text]) => <div key={term}><dt>{term}</dt><dd>{text}</dd></div>)}
          </dl>
        </div>
      </section>
      <p>
        Choosing either option means you agree to this. Until then, izipply reads and saves nothing.{' '}
        <a href={PRIVACY_POLICY} target="_blank" rel="noreferrer">Privacy policy</a>
      </p>
      {agreeError && <p className="form-message" role="alert">{agreeError}</p>}

      <div className="welcome-choices">
        <section className="setting" aria-labelledby="welcome-local-h">
          <div className="setting-body">
            <h2 id="welcome-local-h">Use locally</h2>
            <p>No account needed. Your jobs, profile and saved answers stay in this browser.</p>
            {benefits(LOCAL_BENEFITS)}
          </div>
          <div className="setting-foot">
            <button className={connecting ? 'btn' : 'btn primary'} type="button" disabled={busy} onClick={() => launch('agreeing to use izipply locally', () => agree(next))}>Agree and use locally</button>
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
                    <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://jobs.example.com" required autoFocus disabled={busy || !!connected} />
                  </label>
                  <label className="field">
                    <span>One-time code</span>
                    <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16}
                      value={code} onChange={(event) => setCode(event.target.value)} placeholder="ABCD-2345" required disabled={busy || !!connected} />
                  </label>
                  {error && <p className="form-message" role="alert">{error}</p>}
                  {busy && (
                    <div className="pair-progress" role="status" data-state="loading">
                      <span className="spinner" aria-hidden="true" />
                      <div>
                        <p className="pair-progress-title">Connecting to your server…</p>
                        <p className="pair-progress-note">Checking the one-time code and saving your server.</p>
                      </div>
                    </div>
                  )}
                  {connected && (
                    <div className="pair-success" role="status" data-state="success">
                      <span className="success-badge" aria-hidden="true"><Icon name="check" size={16} /></span>
                      <div>
                        <p className="pair-success-title">Connected to your server</p>
                        <p className="pair-success-note">Server: {connected}. Next step: set up your profile.</p>
                      </div>
                    </div>
                  )}
                  <p className="hint">Have a device token instead? Paste it under <a href="#settings">Settings</a>.</p>
                </>
              ) : benefits(SERVER_BENEFITS)}
            </div>
            <div className="setting-foot">
              {connecting
                ? connected
                  ? <button className="btn primary" type="button" onClick={next}>Continue to Profile</button>
                  : <button className="btn primary" type="submit" disabled={busy || !url || !code}>{busy ? 'Connecting…' : 'Connect'}</button>
                : <button className="btn" type="button" aria-expanded={false} onClick={() => launch('agreeing to connect a server', () => agree(() => setConnecting(true)))}>Agree and connect</button>}
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
