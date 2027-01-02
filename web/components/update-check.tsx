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
export function UpdateCheck({ version, demo, canUpdate = false }: { version: string; demo: boolean; canUpdate?: boolean }) {
  const notice = useNotice();
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState<'starting' | 'restarting' | null>(null);
  const [found, setFound] = useState<Versions | null>(null);
  const request = useRef<AbortController | null>(null);
  const poll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    request.current?.abort();
    clearTimeout(poll.current);
  }, []);

  const waitForRestart = (target: string, startedAt: number) => {
    clearTimeout(poll.current);
    poll.current = setTimeout(() => launch('checking update progress', async () => {
      if (Date.now() - startedAt > 5 * 60_000) {
        setUpdating(null);
        notice('The update is taking longer than expected. Reload in a moment to check.', undefined, { failed: true });
        return;
      }
      try {
        const response = await fetch('/api/update', { cache: 'no-store' });
        if (!response.ok) {
          setUpdating('restarting');
          waitForRestart(target, startedAt);
          return;
        }
        const data = await response.json() as { running: string; status: { state: string; message?: string } };
        if (data.running !== version) {
          setFound({ running: data.running, latest: data.running });
          setUpdating(null);
          notice(`Updated to ${data.running}. Reloading…`);
          window.location.reload();
          return;
        }
        if (data.status.state === 'failed') {
          setUpdating(null);
          notice(data.status.message || 'Update failed. The previous version was kept.', undefined, { failed: true });
          return;
        }
        waitForRestart(target, startedAt);
      } catch {
        // Expected while Docker restarts the web container.
        setUpdating('restarting');
        waitForRestart(target, startedAt);
      }
    }), 3_000);
  };

  const applyUpdate = async () => {
    if (updating || !found) return;
    setUpdating('starting');
    try {
      const response = await fetch('/api/update', { method: 'POST', cache: 'no-store' });
      if (!response.ok) {
        const failed = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(failed.error || `HTTP ${response.status}`);
      }
      const data = await response.json() as { latest?: string };
      const target = data.latest ?? found.latest;
      notice(`Updating to ${target}. The page will reload when the server is back.`);
      waitForRestart(target, Date.now());
    } catch (error) {
      setUpdating(null);
      notice(error instanceof Error ? error.message : 'Could not start the update.', undefined, { failed: true });
    }
  };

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
  if (updating) {
    return (
      <button type="button" className="sidebar-tool sidebar-update" data-busy aria-disabled="true" title="Updating izipply">
        {icon}<span>{updating === 'restarting' ? 'Restarting…' : 'Updating…'}</span>
        {found && <span className="sidebar-tool-state">{found.latest}</span>}
      </button>
    );
  }
  if (found && found.running !== version) {
    return (
      <button type="button" className="sidebar-tool sidebar-update" data-news title={`Reload for ${found.running}`} onClick={() => window.location.reload()}>
        {icon}<span>Reload to update</span><span className="sidebar-tool-state">{found.running}</span>
      </button>
    );
  }
  if (found && newerRelease(found.latest, version)) {
    if (canUpdate) {
      return (
        <button type="button" className="sidebar-tool sidebar-update" data-news title={`Update server to ${found.latest}`} onClick={() => launch('starting server update', applyUpdate)}>
          {icon}<span>Update now</span><span className="sidebar-tool-state">{found.latest}</span>
        </button>
      );
    }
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
