'use client';

import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';
import { addInvitationAction, dismissInvitationAction, removeInvitationAction, updateInvitationAction } from '@/lib/actions';
import type { InvitationView } from '@/lib/invitation-view';
import styles from './interview-invite.module.css';

const FAILED = 'That didn’t save. Check your connection and try again.';

/**
 * One interview invitation from an email: the day, time and sender, with the owner's choice. Nothing
 * is added, moved or removed until a click here, and errors stay beside the button that failed.
 */
export function InterviewInvite({ invite, onDone, inline }: {
  invite: InvitationView;
  /** Runs once a choice is saved, with what it was. */
  onDone?: (choice: 'add' | 'update' | 'remove' | 'dismiss') => void;
  /** One plain line for a Home row, which already names the job: no box, title or sender. */
  inline?: boolean;
}) {
  const [failed, setFailed] = useState('');
  const [busy, start] = useTransition();
  const acting = useRef(false);
  const ref = { uid: invite.uid, messageId: invite.messageId, sequence: invite.sequence };

  const run = (choice: 'add' | 'update' | 'remove' | 'dismiss', work: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
    if (acting.current) return;
    acting.current = true;
    setFailed('');
    start(async () => {
      try {
        const result = await work();
        if (!result.ok) {
          setFailed(result.message);
          return;
        }
        onDone?.(choice);
      } catch {
        setFailed(FAILED);
      } finally {
        acting.current = false;
      }
    });
  };

  const action = invite.kind === 'add' ? () => run('add', () => addInvitationAction(ref))
    : invite.kind === 'update' ? () => run('update', () => updateInvitationAction(ref))
      : invite.kind === 'remove' ? () => run('remove', () => removeInvitationAction(ref))
        : null;
  const label = invite.kind === 'add' ? 'Add to calendar'
    : invite.kind === 'update' ? 'Update the time'
      : invite.kind === 'remove' ? 'Remove from calendar'
        : '';
  const actionClass = invite.kind === 'remove' ? 'btn danger' : 'btn';

  return (
    <div className={styles.invite} data-kind={invite.kind} data-inline={inline || undefined}>
      <div className={styles.info}>
        <p className={styles.line}>
          {invite.kind === 'added' && <strong>Added to your calendar</strong>}
          {invite.kind === 'update' && <strong>New interview time: {invite.when}</strong>}
          {invite.kind === 'remove' && <strong>Cancelled interview: {invite.when}</strong>}
          {invite.kind === 'add' && <strong>{inline ? 'Interview' : 'Interview invitation:'} {invite.when}</strong>}
          {invite.kind === 'added' && <span>{invite.when}</span>}
          {!inline && invite.title && <span className={styles.title}>{invite.title}</span>}
          {!inline && invite.who && <span className={styles.who}>from {invite.who}</span>}
        </p>
        {(invite.kind === 'update' || invite.kind === 'remove') && invite.scheduledWhen && (
          <p className={styles.scheduled}>
            {invite.kind === 'remove' && invite.ownEntry
              ? 'This is an entry you made yourself on your calendar: '
              : invite.edited ? 'You changed this on your calendar: ' : 'On your calendar now: '}
            {invite.scheduledWhen}
          </p>
        )}
        {invite.kind === 'remove' && invite.notes && (
          <p className={styles.notes}>{invite.notes}</p>
        )}
      </div>
      <div className={styles.actions}>
        {invite.kind === 'added' ? (
          <Link className="btn quiet" href={invite.calendarHref}>Open in Calendar</Link>
        ) : (
          <>
            <button type="button" className={actionClass} disabled={busy} onClick={action ?? undefined}>{label}</button>
            <button
              type="button"
              className="btn quiet"
              disabled={busy}
              onClick={() => run('dismiss', () => dismissInvitationAction(ref))}
            >
              Dismiss
            </button>
          </>
        )}
      </div>
      {failed && <p role="alert" className={`problem ${styles.error}`}>{failed}</p>}
    </div>
  );
}
