'use client';

import { useOptimistic, useState, useTransition } from 'react';
import type { Status } from '@shared/types';
import { STATUS_LABEL, STATUSES } from '@shared/types';
import { useNotice } from '@/components/notice';
import { deleteJobAction, markNoResponseAction, reopenNoResponseAction, setStatusAction } from '@/lib/actions';
import { NO_RESPONSE_LABEL } from '@/lib/no-response';
import { TRASH_DAYS } from '@/lib/trash';

export function StatusPicker({ jobId, status, noResponseAt = null, name = 'Job' }: {
  jobId: string;
  status: Status;
  /** When the job is closed as no response, in milliseconds; null otherwise. */
  noResponseAt?: number | null;
  /** The job's name for the toast. */
  name?: string;
}) {
  const [shown, show] = useOptimistic(status);
  const [failed, setFailed] = useState(false);
  const [working, start] = useTransition();
  const notice = useNotice();
  const closed = status === 'applied' && noResponseAt !== null;
  const pick = (next: Status) =>
    start(async () => {
      show(next);
      setFailed(false);
      try {
        await setStatusAction(jobId, next);
      } catch {
        setFailed(true);
      }
    });
  const mark = () => start(async () => {
    setFailed(false);
    try {
      const at = await markNoResponseAction(jobId);
      if (at === null) return setFailed(true);
      notice(`${name} marked as no response.`, () => start(async () => {
        try {
          const reverted = await reopenNoResponseAction(jobId, at);
          notice(reverted
            ? `${name} is waiting to hear again.`
            : `Nothing moved back: ${name} changed since.`);
        } catch {
          notice('That didn’t save. Check your connection and try again.', undefined, { failed: true });
        }
      }));
    } catch {
      setFailed(true);
    }
  });
  const reopen = () => start(async () => {
    setFailed(false);
    try {
      await reopenNoResponseAction(jobId);
      notice(`${name} is waiting to hear again.`);
    } catch {
      setFailed(true);
    }
  });
  return (
    <>
      <div className="picker" role="group" aria-label="Status">
        {STATUSES.map((s) => (
          <button key={s} type="button" className={`s-${s}`} aria-pressed={shown === s} onClick={() => pick(s)}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      {closed && (
        <div className="row">
          <span className="status" style={{ '--s': 'var(--text-3)' } as React.CSSProperties}>{NO_RESPONSE_LABEL}</span>
          <span className="hint">This job is closed as no response. It stays out of Waiting to hear.</span>
        </div>
      )}
      {status === 'applied' && !closed && (
        <div className="row">
          <button type="button" className="btn" disabled={working} onClick={mark}>No response</button>
        </div>
      )}
      {closed && (
        <div className="row">
          <button type="button" className="btn" disabled={working} onClick={reopen}>Reopen</button>
        </div>
      )}
      {failed && <p role="alert" className="problem">The status didn’t save. Check your connection and try again.</p>}
    </>
  );
}

export function DeleteJob({ jobId, name }: { jobId: string; name: string }) {
  const [busy, start] = useTransition();
  return (
    <button
      type="button"
      className="btn danger"
      disabled={busy}
      onClick={() => confirm(`Delete ${name}? It moves to Trash, where you can restore it for ${TRASH_DAYS} days.`) && start(() => deleteJobAction(jobId))}
    >
      Delete job
    </button>
  );
}
