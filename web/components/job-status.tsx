'use client';

import { useOptimistic, useState, useTransition } from 'react';
import type { Status } from '@shared/types';
import { STATUS_LABEL, STATUSES } from '@shared/types';
import { useNotice } from '@/components/notice';
import { deleteJobAction, markNoResponseAction, reopenNoResponseAction, setStatusAction, undoStatusAction } from '@/lib/actions';
import { NO_RESPONSE_LABEL } from '@/lib/no-response';
import { TRASH_DAYS } from '@/lib/trash';
import { Button } from '@/components/ui/button';

/** The latest change Undo takes back, and the status it puts back. */
interface Undo {
  from: Status;
  to: Status;
}

/** Where each status usually goes next. These stand out; every other status stays in its place, just quieter. */
const LIKELY: Record<Status, readonly Status[]> = {
  saved: ['applied'],
  filled: ['applied'],
  applied: ['interviewing', 'rejected'],
  interviewing: ['offer', 'rejected'],
  offer: ['rejected', 'withdrawn'],
  rejected: [],
  withdrawn: [],
};

export function StatusPicker({ jobId, status, undo, noResponseAt = null, name = 'Job' }: {
  jobId: string;
  status: Status;
  undo?: Undo;
  /** When the job is closed as no response, in milliseconds; null otherwise. */
  noResponseAt?: number | null;
  /** The job's name for the toast. */
  name?: string;
}) {
  const [shown, show] = useOptimistic(status);
  const [failed, setFailed] = useState('');
  // Undo belongs to a change made here, so opening the job later doesn't bring the offer back.
  const [changedTo, setChangedTo] = useState<Status | null>(null);
  const [working, start] = useTransition();
  const [reverting, revert] = useTransition();
  const notice = useNotice();
  const closed = status === 'applied' && noResponseAt !== null;
  const pick = (next: Status) =>
    start(async () => {
      show(next);
      setFailed('');
      try {
        await setStatusAction(jobId, next);
        // Pressing the status it already has changes nothing, so it brings no Undo back.
        if (next !== status) setChangedTo(next);
      } catch {
        setFailed('The status didn’t save. Check your connection and try again.');
      }
    });
  const takeBack = () => {
    if (!undo) return;
    revert(async () => {
      setFailed('');
      try {
        const reverted = await undoStatusAction(jobId, undo.to);
        if (!reverted) setFailed('That change can’t be undone any more: the status has moved on since.');
      } catch {
        setFailed('That change wasn’t taken back. Check your connection and try again.');
      }
    });
  };
  const mark = () => start(async () => {
    setFailed('');
    try {
      const at = await markNoResponseAction(jobId);
      if (at === null) return setFailed('The status didn’t save. Check your connection and try again.');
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
      setFailed('The status didn’t save. Check your connection and try again.');
    }
  });
  const reopen = () => start(async () => {
    setFailed('');
    try {
      await reopenNoResponseAction(jobId);
      notice(`${name} is waiting to hear again.`);
    } catch {
      setFailed('The status didn’t save. Check your connection and try again.');
    }
  });
  return (
    <>
      <div className="picker" role="group" aria-label="Status">
        {STATUSES.map((s) => (
          <button key={s} type="button" className={`status-pill s-${s}`} aria-pressed={shown === s} data-likely={LIKELY[shown].includes(s) || undefined} onClick={() => pick(s)}>
            {STATUS_LABEL[s]}
          </button>
        ))}
        {status === 'applied' && !closed && (
          <Button variant="quiet" disabled={working} onClick={mark}>No response</Button>
        )}
        {closed && (
          <Button disabled={working} onClick={reopen}>Reopen</Button>
        )}
      </div>
      {closed && (
        <div className="row">
          <span className="status" style={{ '--s': 'var(--text-3)' } as React.CSSProperties}>{NO_RESPONSE_LABEL}</span>
          <span className="hint">This job is closed as no response. It stays out of Waiting to hear.</span>
        </div>
      )}
      {undo && shown === undo.to && changedTo === undo.to && (
        <p className="status-undo" role="note">
          <span>
            Moved to {STATUS_LABEL[undo.to]}.{' '}
            <Button variant="quiet" size="sm" disabled={reverting || working} onClick={takeBack}>
              {reverting ? 'Undoing…' : 'Undo'}
            </Button>{' '}
            back to {STATUS_LABEL[undo.from]}.
          </span>
        </p>
      )}
      {failed && <p role="alert" className="problem">{failed}</p>}
    </>
  );
}

export function DeleteJob({ jobId, name }: { jobId: string; name: string }) {
  const [busy, start] = useTransition();
  return (
    <Button
      variant="danger"
      disabled={busy}
      onClick={() => confirm(`Delete ${name}? It moves to Trash, where you can restore it for ${TRASH_DAYS} days.`) && start(() => deleteJobAction(jobId))}
    >
      Delete job
    </Button>
  );
}
