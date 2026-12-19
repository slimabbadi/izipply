'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { Status } from '@shared/types';
import { STATUS_LABEL } from '@shared/types';
import { Trash2 } from 'lucide-react';
import { SectionCard } from '@/components/section-card';
import { Button } from '@/components/ui/button';
import { emptyTrashAction, purgeTrashAction, restoreTrashAction } from '@/lib/actions';

export interface TrashRow {
  id: string;
  company: string;
  title: string;
  status: Status;
  /** The day it was deleted, already worded. */
  when: string;
  /** Days until it is erased, rounded up. 0 once it is due. */
  daysLeft: number;
}

const timeLeft = (days: number) =>
  days === 0 ? 'Due to be deleted permanently.' : `Deleted permanently in ${days} ${days === 1 ? 'day' : 'days'}.`;

/** A job saved with a link only has neither a company nor a role to call it by. */
const nameOf = (row: { company: string; title: string }) => row.company || row.title || 'Untitled job';

const jobs = (count: number) => `${count} ${count === 1 ? 'job' : 'jobs'}`;

/**
 * Trashed jobs, each one restorable until it is erased. Restoring puts the job back where it was; a job
 * with the same posting or company and role added since keeps its place and this one stays in Trash.
 */
export function Trash({ rows, description }: { rows: TrashRow[]; description: React.ReactNode }) {
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);

  const run = (failure: string, work: () => Promise<{ text: string; failed?: boolean }>) => start(async () => {
    setMessage(null);
    try {
      setMessage(await work());
    } catch {
      setMessage({ text: failure, failed: true });
    }
  });

  const restore = (row: TrashRow) => run('That job wasn’t brought back. Check your connection and try again.', async () =>
    (await restoreTrashAction(row.id))
      ? { text: `${nameOf(row)} is back on the board.` }
      : { text: `${nameOf(row)} wasn’t brought back. It was added again, or already erased.`, failed: true });

  const purge = (row: TrashRow) => {
    if (!confirm(`Delete ${nameOf(row)} forever? Its notes, history, schedule and emails are erased. You can’t undo this.`)) return;
    run('That job wasn’t deleted. Check your connection and try again.', async () =>
      (await purgeTrashAction(row.id))
        ? { text: `${nameOf(row)} is deleted forever.` }
        : { text: 'That job is no longer in Trash.', failed: true });
  };

  const empty = () => {
    if (!confirm(`Delete ${jobs(rows.length)} forever? Their notes, history, schedules and emails are erased. You can’t undo this.`)) return;
    // Only the jobs on this page: one deleted since it was drawn has not been confirmed.
    run('Trash wasn’t emptied. Check your connection and try again.', async () =>
      ({ text: `${jobs(await emptyTrashAction(rows.map((row) => row.id)))} deleted forever.` }));
  };

  return (
    <>
      {message && <p className={message.failed ? 'problem' : 'hint'} role="status">{message.text}</p>}
      {rows.length === 0 ? (
        <section className="empty">
          <p>Trash is empty. Jobs you delete land here.</p>
          <p className="hint">{description}</p>
          <Button asChild><Link href="/board">Open the board</Link></Button>
        </section>
      ) : (
        <SectionCard
          titleId="trash-h"
          title="Deleted jobs"
          description={description}
          action={<Button variant="danger" disabled={busy} onClick={empty}>Empty Trash</Button>}
          contentClassName="gap-0 p-0"
          aria-busy={busy || undefined}
        >
          {rows.map((row) => (
            <section
              key={row.id}
              data-trash-row
              aria-label={nameOf(row)}
              className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b border-border px-5 py-4 last:border-b-0 desk:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <span className="grid size-8 place-items-center rounded-sm border border-line bg-control text-text-2" aria-hidden>
                <Trash2 className="icon" size={16} />
              </span>
              <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                <h2 className="text-label font-semibold">{row.company || row.title || 'Untitled job'}</h2>
                <p className="text-caption text-text-2">
                  {/* With no company the role is already the heading. */}
                  {row.company && row.title && <><span data-role>{row.title}</span> · </>}Deleted {row.when}
                </p>
                <p className="text-caption text-text-3">Was {STATUS_LABEL[row.status]}. {timeLeft(row.daysLeft)}</p>
              </div>
              <div className="col-span-2 flex flex-wrap gap-2 desk:col-span-1">
                <Button disabled={busy} onClick={() => restore(row)}>Restore</Button>
                <Button variant="danger" disabled={busy} onClick={() => purge(row)}>Delete forever</Button>
              </div>
            </section>
          ))}
        </SectionCard>
      )}
    </>
  );
}
