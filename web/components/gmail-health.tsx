import Link from 'next/link';
import { agoInline } from '@/lib/dates';
import { isDemoMode } from '@/lib/demo/mode';
import type { GmailHealth, GmailHealthState } from '@/lib/gmail-account';
import { settingsTabHref } from '@/lib/settings-tabs';

const RECONNECT = '/api/gmail/connect';
const SETTINGS = `${settingsTabHref('connection')}#gmail-h`;

/** The connection as one line, in the same words on Today and in Settings. */
export function gmailHeadline(health: GmailHealth): string {
  switch (health.state) {
    case 'never': return 'Gmail isn’t connected';
    case 'ok': return `Watching ${health.email}`;
    case 'stale': return `Connected to ${health.email}, not checking`;
    case 'reauth': return 'Needs reconnecting';
    case 'error': return `Connected to ${health.email}, last check had a problem`;
  }
}

/** The status dot colour for each state, shared so the two pages cannot disagree. */
export const GMAIL_HEALTH_DOT: Record<GmailHealthState, string> = {
  never: 's-withdrawn', ok: 's-offer', stale: 's-withdrawn', reauth: 's-rejected', error: 's-withdrawn',
};

/**
 * The Gmail line on Today: what the worker actually recorded, never more. A mailbox that was never
 * connected, one that stopped being checked, and one Google no longer accepts each say so in their
 * own words, with the last successful read and the last error next to it. Settings is one click
 * away, and a connection Google refused can be remade from here.
 */
export function GmailHealthPanel({ health }: { health: GmailHealth }) {
  if (isDemoMode()) {
    return (
      <section className="prompt gmail-health" aria-label="Gmail connection" data-state="never">
        <div className="gmail-health-body">
          <span className="status s-withdrawn">Gmail is off in the demo</span>
          <span>The replies and emails on this page are example data. No mailbox is connected or read.</span>
        </div>
        <span className="gmail-health-actions">
          <Link className="btn quiet" href={SETTINGS}>Gmail settings</Link>
        </span>
      </section>
    );
  }
  return (
    <section className="prompt gmail-health" aria-label="Gmail connection" data-state={health.state}>
      <div className="gmail-health-body">
        <span className={`status ${GMAIL_HEALTH_DOT[health.state]}`}>{gmailHeadline(health)}</span>
        {health.state === 'never' ? (
          <span>Replies to your applications won’t show up on Home until it is connected.</span>
        ) : (
          <span>
            {health.lastSuccessAt
              ? `Last successful check ${agoInline(health.lastSuccessAt)}.`
              : 'No check has finished reading Gmail yet.'}
            {health.state === 'stale' && ' New mail isn’t arriving yet.'}
          </span>
        )}
        {health.problem && <span role="alert" className="problem">{health.problem}</span>}
        {health.state === 'reauth' && (
          <span className="hint">
            Reconnect to read job mail again. It catches up on what arrived while it couldn’t check, and nothing
            is added to your board or changed without your confirmation.
          </span>
        )}
      </div>
      <span className="gmail-health-actions">
        {health.state === 'reauth' ? (
          <a className="btn" href={RECONNECT}>Reconnect Gmail</a>
        ) : health.state === 'never' ? (
          <a className="btn" href={RECONNECT}>Connect Gmail</a>
        ) : null}
        <Link className="btn quiet" href={SETTINGS}>Gmail settings</Link>
      </span>
    </section>
  );
}
