import Link from 'next/link';
import { browserLink, CONNECT_PATH, CONNECTION_COPY, timeSince } from '@shared/connection-copy';

/**
 * Whether a browser extension is syncing, from the newest time a sync token was used. The words come from the
 * same module as the extension's sync pill. `side` is the sidebar footer; `head` is the Settings header.
 */
export function ExtensionConnection({ lastSync, now, variant }: { lastSync: Date | null; now: Date; variant: 'side' | 'head' }) {
  const link = browserLink(lastSync?.getTime(), now.getTime());
  return (
    <div className={`ext-conn ext-conn-${variant}`} data-link={link}>
      <p className="ext-conn-label">{CONNECTION_COPY.extension}</p>
      <p className="ext-conn-state">
        <span className="ext-conn-dot" aria-hidden="true" />
        {lastSync ? CONNECTION_COPY.lastSync(timeSince(lastSync.getTime(), now.getTime())) : CONNECTION_COPY.never}
      </p>
      {link === 'never' && <Link href={CONNECT_PATH} className="ext-conn-link">{CONNECTION_COPY.connect}</Link>}
    </div>
  );
}
