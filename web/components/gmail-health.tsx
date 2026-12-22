import Link from 'next/link';
import { HomeSection } from '@/components/home-list';
import { Button } from '@/components/ui/button';
import { agoInline } from '@/lib/dates';
import { isDemoMode } from '@/lib/demo/mode';
import type { GmailHealth, GmailHealthState } from '@/lib/gmail-account';
import { settingsTabHref } from '@/lib/settings-tabs';
import styles from './home-list.module.css';

const RECONNECT = '/api/gmail/connect';
const SETTINGS = `${settingsTabHref('connection')}#gmail-h`;

/** The connection as one line, in the same words on Home and in Settings. */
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

/** What the worker recorded, as one sentence: never more than it knows. */
function detail(health: GmailHealth): string {
  if (health.state === 'never') return 'Connect it, and replies to your applications show up here.';
  const read = health.lastSuccessAt ? `Last read ${agoInline(health.lastSuccessAt)}.` : 'It hasn’t been read yet.';
  return health.state === 'reauth' ? `${read} Reconnecting also fetches the job mail you missed.` : `${read} New replies may be missing.`;
}

/**
 * The Gmail row on Home, only while mail is not being read. A mailbox that was never connected, one
 * that stopped being checked and one Google no longer accepts each say so in their own words.
 */
export function GmailHealthRow({ health }: { health: GmailHealth }) {
  const demo = isDemoMode();
  const connect = !demo && (health.state === 'never' ? 'Connect Gmail' : health.state === 'reauth' ? 'Reconnect Gmail' : null);
  return (
    <HomeSection id="gmail" title={demo ? 'Gmail is off in the demo' : health.state === 'reauth' ? 'Gmail needs reconnecting' : gmailHeadline(health)} raised={!demo && health.state !== 'never'}>
      <div className={styles.gmail} data-state={health.state}>
        <div>
          <p>{demo ? 'The emails on this page are examples.' : detail(health)}</p>
          {!demo && health.problem && <p role="alert" className="problem">{health.problem}</p>}
        </div>
        <span>
          {connect && <Button asChild className="h-8 px-3"><a href={RECONNECT}>{connect}</a></Button>}
          <Button asChild variant="quiet" className="h-8"><Link href={SETTINGS}>Gmail settings</Link></Button>
        </span>
      </div>
    </HomeSection>
  );
}
