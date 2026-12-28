'use client';

import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { newerRelease, REPO } from '@shared/version';
import { launch } from '@shared/tasks';
import { useNotice } from './notice';

/** What /api/version answers: the release this server runs and the newest published one. */
export interface Versions {
  running: string;
  latest: string;
}

/**
 * The running version, and a check for a newer one when the owner asks. A tab left open across an update
 * offers to reload; a newer release links to its notes.
 */
export function UpdateCheck({ version, demo }: { version: string; demo: boolean }) {
  const notice = useNotice();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Versions | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const look = async () => {
    if (busy) return;
    if (demo) return notice('The demo always runs the newest release.');
    const abort = new AbortController();
    request.current = abort;
    setBusy(true);
    try {
      const response = await fetch('/api/version', { cache: 'no-store', signal: abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const versions = await response.json() as Versions;
      setFound(versions);
      if (versions.running !== version) notice(`izipply was updated to ${versions.running}. Reload to use it.`);
      else if (newerRelease(versions.latest, version)) notice(`${versions.latest} is out. This server runs ${version}.`);
      else if (newerRelease(version, '0.0.0')) notice(`You have the newest version, ${version}.`);
      else notice(`This is a development build. The newest release is ${versions.latest}.`);
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error('izipply: checking for an update failed:', error);
      notice('Couldn’t check for updates. Try again later.', undefined, { failed: true });
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  };

  const icon = <RefreshCw className="icon" size={16} aria-hidden />;
  if (found && found.running !== version) {
    return (
      <button type="button" className="sidebar-tool sidebar-update" data-news title={`Reload for ${found.running}`} onClick={() => window.location.reload()}>
        {icon}<span>Reload to update</span><span className="sidebar-tool-state">{found.running}</span>
      </button>
    );
  }
  if (found && newerRelease(found.latest, version)) {
    return (
      <a className="sidebar-tool sidebar-update" data-news href={`${REPO}/releases/tag/${found.latest}`} target="_blank" rel="noreferrer" title={`What’s new in ${found.latest}`}>
        {icon}<span>Update available</span><span className="sidebar-tool-state">{found.latest}</span>
      </a>
    );
  }
  return (
    <button type="button" className="sidebar-tool sidebar-update" data-busy={busy || undefined} aria-disabled={busy || undefined} title={`Check for updates. Running ${version}`} onClick={() => launch('checking for an update', look)}>
      {icon}<span>{busy ? 'Checking for updates' : 'Check for updates'}</span>
      {!busy && <span className="sidebar-tool-state">{version}</span>}
    </button>
  );
}
