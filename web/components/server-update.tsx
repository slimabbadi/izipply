'use client';

import { useEffect, useRef, useState } from 'react';
import { newerRelease, REPO } from '@shared/version';
import { launch } from '@shared/tasks';
import type { UpdateStatus } from '@/lib/self-update';
import { useNotice } from './notice';
import { Button, SETTING_ACTION } from './ui/button';

export function ServerUpdate({ version, initialStatus }: { version: string; initialStatus: UpdateStatus }) {
  const notice = useNotice();
  const [checking, setChecking] = useState(false);
  const [latest, setLatest] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus>(initialStatus);
  const [restarting, setRestarting] = useState(false);
  const poll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const busy = status.state === 'queued' || status.state === 'running';
  const hasNewer = !!latest && newerRelease(latest, version);

  useEffect(() => () => clearTimeout(poll.current), []);

  const schedulePoll = (startedAt: number) => {
    clearTimeout(poll.current);
    poll.current = setTimeout(() => launch('polling server update status', async () => {
      if (Date.now() - startedAt > 5 * 60_000) {
        setRestarting(false);
        setStatus({ state: 'failed', message: 'The update is taking longer than expected. Reload to check.' });
        return;
      }
      try {
        const response = await fetch('/api/update', { cache: 'no-store' });
        if (!response.ok) {
          setRestarting(true);
          schedulePoll(startedAt);
          return;
        }
        const data = await response.json() as { running: string; status: UpdateStatus };
        if (data.running !== version) {
          notice(`Updated to ${data.running}. Reloading…`);
          window.location.reload();
          return;
        }
        setRestarting(false);
        setStatus(data.status);
        if (data.status.state === 'queued' || data.status.state === 'running') {
          schedulePoll(startedAt);
        } else if (data.status.state === 'failed') {
          notice(data.status.message || 'Update failed. The previous version was kept.', undefined, { failed: true });
        }
      } catch {
        setRestarting(true);
        schedulePoll(startedAt);
      }
    }), 3_000);
  };

  useEffect(() => {
    if (initialStatus.state === 'queued' || initialStatus.state === 'running') {
      schedulePoll(Date.now());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only resume polling if the server loaded mid-update
  }, []);

  const check = async () => {
    if (checking || busy) return;
    setChecking(true);
    try {
      const response = await fetch('/api/version', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as { running: string; latest: string };
      setLatest(data.latest);
      if (data.running !== version) {
        notice(`izipply was updated to ${data.running}. Reloading…`);
        window.location.reload();
      } else if (newerRelease(data.latest, version)) {
        notice(`${data.latest} is available.`);
      } else {
        notice(`You are on the newest version, ${version}.`);
      }
    } catch {
      notice('Couldn’t check for updates. Try again later.', undefined, { failed: true });
    } finally {
      setChecking(false);
    }
  };

  const updateNow = async () => {
    if (busy) return;
    setStatus({ state: 'queued', target: latest ?? undefined });
    try {
      const response = await fetch('/api/update', { method: 'POST', cache: 'no-store' });
      if (!response.ok) {
        const failed = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(failed.error || `HTTP ${response.status}`);
      }
      const data = await response.json() as { latest?: string; status?: UpdateStatus };
      if (data.latest) setLatest(data.latest);
      if (data.status) setStatus(data.status);
      if (data.status?.state === 'queued' || data.status?.state === 'running') {
        notice(`Updating to ${data.latest ?? 'the latest release'}. The page will reload when the server is back.`);
        schedulePoll(Date.now());
      } else {
        notice(`Already running ${version}.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not start the update.';
      setStatus({ state: 'failed', message });
      notice(message, undefined, { failed: true });
    }
  };

  return (
    <section className="setting" aria-labelledby="updates-h">
      <div className="setting-body">
        <h2 id="updates-h">Updates</h2>
        <p>
          Running <strong>{version}</strong>.
          {busy && (restarting ? ' Restarting containers…' : ` Updating to ${status.target ?? 'the latest release'}…`)}
          {!busy && hasNewer && (
            <>
              {' '}{latest} is available (
              <a href={`${REPO}/releases/tag/${latest}`} target="_blank" rel="noreferrer">release notes</a>).
            </>
          )}
          {!busy && !hasNewer && latest && ' You are up to date.'}
        </p>
        {status.state === 'failed' && status.message && (
          <p className="hint" role="alert">Last update failed: {status.message}</p>
        )}
      </div>
      <div className="setting-foot">
        <Button type="button" className={SETTING_ACTION} disabled={checking || busy} onClick={() => launch('checking for updates', check)}>
          {checking ? 'Checking…' : 'Check for updates'}
        </Button>
        <Button
          type="button"
          variant={hasNewer ? 'primary' : 'default'}
          className={SETTING_ACTION}
          disabled={busy || (latest !== null && !hasNewer)}
          onClick={() => launch('starting server update', updateNow)}
        >
          {busy ? (restarting ? 'Restarting…' : 'Updating…') : hasNewer ? `Update to ${latest}` : 'Update now'}
        </Button>
      </div>
    </section>
  );
}
