import Link from 'next/link';
import { browserLink, CONNECT_PATH, CONNECTION_CONNECT, CONNECTION_EXTENSION, CONNECTION_NEVER, connectionLastSync, timeSince } from '@shared/vocab';
import { isDemoMode } from '@/lib/demo/mode';

/**
 * Whether a browser extension is syncing, from the newest time a sync token was used. The words come from the
 * same module as the extension's sync pill. `side` is the sidebar footer; `head` is the Settings header.
 */
export function ExtensionConnection({ lastSync, now, variant }: { lastSync: Date | null; now: Date; variant: 'side' | 'head' }) {
  if (isDemoMode()) {
    return (
      <div className={`ext-conn ext-conn-${variant}`} data-link="never">
        <p className="ext-conn-label">{CONNECTION_EXTENSION}</p>
        <p className="ext-conn-state">
          <span className="ext-conn-dot" aria-hidden="true" />
          Off in the demo
        </p>
      </div>
    );
  }
  const link = browserLink(lastSync?.getTime(), now.getTime());
  return (
    <div className={`ext-conn ext-conn-${variant}`} data-link={link}>
      <p className="ext-conn-label">{CONNECTION_EXTENSION}</p>
      <p className="ext-conn-state">
        <span className="ext-conn-dot" aria-hidden="true" />
        {lastSync ? connectionLastSync(timeSince(lastSync.getTime(), now.getTime())) : CONNECTION_NEVER}
      </p>
      {link === 'never' && <Link href={CONNECT_PATH} className="ext-conn-link">{CONNECTION_CONNECT}</Link>}
    </div>
  );
}
