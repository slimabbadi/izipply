import { connectionLastSync, timeSince } from '../lib/vocab';
import { syncPill } from '../lib/sync-status';
import type { SyncStatus } from '../lib/sync-status';

/**
 * Whether this browser is syncing with the owner's server, for the extension menu, the problem line outside it and the dashboard sidebar. Pass `href`
 * (a link) or `onClick` (a button) to send the owner to the sync settings; with neither it is plain text.
 */
export function SyncPill({ status, href, onClick }: { status: SyncStatus; href?: string; onClick?: () => void }) {
  const { state, label } = syncPill(status);
  // Hover text only, so the words in the pill are the whole answer and the time never goes stale in a screen reader.
  const title = status.lastSync ? connectionLastSync(timeSince(status.lastSync, Date.now())) : undefined;
  const scope = `Sync: ${label}${href || onClick ? '. Open sync settings' : ''}`;
  const common = { className: 'sync-pill', 'data-state': state, title, 'aria-label': scope };
  if (href) return <a {...common} href={href}>{label}</a>;
  if (onClick) return <button {...common} type="button" onClick={onClick}>{label}</button>;
  return <span {...common}>{label}</span>;
}
