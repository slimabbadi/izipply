'use client';

import { useTransition } from 'react';
import type { Status } from '@shared/types';
import { STATUS_LABEL } from '@shared/types';
import type { Selection } from '@shared-ui/useSelection';
import { duringListMutation } from '@/components/use-list-view';
import { useNotice } from '@/components/notice';
import type { AcceptedReply, AddedFound, FoundGroup, MovedJob, Waiting } from '@/lib/bulk';
import type { NoResponseMark } from '@/lib/jobs';
import {
  bulkAcceptRepliesAction, bulkAddFoundAction, bulkDeleteJobsAction, bulkIgnoreEmailsAction, bulkMarkNoResponseAction,
  bulkMoveJobsAction, bulkReopenNoResponseAction, bulkRestoreIgnoredAction, bulkRestoreJobsAction, bulkRevertMovesAction,
  bulkUndoAcceptedRepliesAction, bulkUndoAddedFoundAction, bulkUndoNoResponseAction,
} from '@/lib/bulk-actions';
import { markNoResponseAction, reopenNoResponseAction } from '@/lib/actions';
import { TRASH_DAYS } from '@/lib/trash';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Runs a bulk action as a transition, and says so when it fails. */
export function useBulkTask() {
  const [busy, start] = useTransition();
  const show = useNotice();
  const run = (task: () => Promise<void>) =>
    start(async () => {
      try {
        await duringListMutation(task);
      } catch {
        show('That didn’t save. Check your connection and try again.', undefined, { failed: true });
      }
    });
  return { busy, run, show };
}

/** Sets emails aside from one list, and puts them back on Undo. */
export function useIgnore(from: Waiting, name: (n: number) => string, onDone: () => void, actions?: {
  ignoreEmails?: (emailIds: string[], from: Waiting) => Promise<{ ignored: string[] }>;
  restoreIgnored?: (emailIds: string[], to: Waiting) => Promise<{ restored: number }>;
}) {
  const { busy, run, show } = useBulkTask();
  const ignoreEmails = actions?.ignoreEmails ?? bulkIgnoreEmailsAction;
  const restoreIgnored = actions?.restoreIgnored ?? bulkRestoreIgnoredAction;
  const restore = (ids: string[]) => run(async () => {
    await restoreIgnored(ids, from);
    show('Brought them back.');
  });
  const ignore = (ids: string[], count: number) => run(async () => {
    const { ignored } = await ignoreEmails(ids, from);
    onDone();
    show(`${name(count)} ignored.`, ignored.length ? () => restore(ignored) : undefined);
  });
  return { busy, ignore };
}

/** Adds found applications to the board, and takes them off again on Undo. */
export function useAddFound(onDone: () => void) {
  const { busy, run, show } = useBulkTask();
  const takeOff = (added: AddedFound[]) => run(async () => {
    const { restored } = await bulkUndoAddedFoundAction(added);
    show(`Took ${plural(restored, 'application')} off the board again.`);
  });
  const add = (groups: FoundGroup[], to: string) => run(async () => {
    const { added } = await bulkAddFoundAction(groups);
    onDone();
    show(`${plural(added.length, 'application')} added to ${to}.`, added.length ? () => takeOff(added) : undefined);
  });
  return { busy, add };
}

export type JobOptimistic = (change: { ids: string[]; status: Status | 'deleted' } | { ids: string[]; noResponseAt: number | null }) => void;

/** Closes one waiting job as no response, with an Undo that never overwrites a later change. */
export function useSingleNoResponse(optimistic: JobOptimistic) {
  const [busy, start] = useTransition();
  const show = useNotice();
  const mark = (id: string, name: string) => start(async () => {
    optimistic({ ids: [id], noResponseAt: Date.now() });
    try {
      const at = await markNoResponseAction(id);
      if (at === null) {
        show('That job is no longer waiting to hear.');
        return;
      }
      show(`${name} marked as no response.`, () => start(async () => {
        optimistic({ ids: [id], noResponseAt: null });
        try {
          const reverted = await reopenNoResponseAction(id, at);
          show(reverted
            ? `${name} is waiting to hear again.`
            : `Nothing moved back: ${name} changed since.`);
        } catch {
          show('That didn’t save. Check your connection and try again.', undefined, { failed: true });
        }
      }));
    } catch {
      show('That didn’t save. Check your connection and try again.', undefined, { failed: true });
    }
  });
  return { busy, mark };
}

/** Marks one waiting job as its pending reply suggests and files that reply under it, with Undo. */
export function useSingleReplyStatus(optimistic: JobOptimistic) {
  const [busy, start] = useTransition();
  const show = useNotice();
  const mark = (id: string, name: string, emailId: string, status: Status) => start(async () => {
    optimistic({ ids: [id], status });
    try {
      let accepted: AcceptedReply[] = [];
      await duringListMutation(async () => {
        ({ accepted } = await bulkAcceptRepliesAction([{ emailId, jobId: id, status }]));
      });
      const item = accepted[0];
      if (!item) {
        show('That reply was already handled, or the job changed since.');
        return;
      }
      show(
        item.moved ? `${name} marked as ${STATUS_LABEL[status].toLowerCase()}.` : `Reply accepted for ${name}.`,
        () => start(async () => {
          if (item.moved) optimistic({ ids: [id], status: item.moved.from });
          try {
            let restored = 0;
            await duringListMutation(async () => {
              ({ restored } = await bulkUndoAcceptedRepliesAction(accepted));
            });
            show(restored ? 'Reply back in Replies to check.' : `Nothing moved back: ${name} changed since.`);
          } catch {
            show('That didn’t save. Check your connection and try again.', undefined, { failed: true });
          }
        }),
      );
    } catch {
      show('That didn’t save. Check your connection and try again.', undefined, { failed: true });
    }
  });
  return { busy, mark };
}

type Optimistic = JobOptimistic;

/** Moving, closing and deleting the picked jobs on the board, each with Undo. `show` the change at once with `optimistic`. */
export function useJobBulk(picks: Selection, optimistic: Optimistic) {
  const { busy, run, show } = useBulkTask();

  const undoMark = (marked: NoResponseMark[]) => run(async () => {
    optimistic({ ids: marked.map((mark) => mark.id), noResponseAt: null });
    const { reverted } = await bulkUndoNoResponseAction(marked);
    show(reverted
      ? `${plural(reverted, 'job')} ${reverted === 1 ? 'is' : 'are'} waiting to hear again.`
      : 'Nothing moved back: those jobs changed since.');
  });

  const undoMoves = (moved: MovedJob[]) => run(async () => {
    for (const from of new Set(moved.map((m) => m.from))) {
      optimistic({ ids: moved.filter((m) => m.from === from).map((m) => m.id), status: from });
    }
    const { reverted } = await bulkRevertMovesAction(moved);
    const left = moved.length - reverted;
    const note = left
      ? ` ${plural(left, 'job')} changed since, so ${left === 1 ? 'it was' : 'they were'} left alone.`
      : '';
    show(reverted ? `Moved ${plural(reverted, 'job')} back.${note}` : `Nothing moved back.${note}`);
  });

  const markNoResponse = () => {
    const ids = picks.ids;
    return run(async () => {
      optimistic({ ids, noResponseAt: Date.now() });
      const { changed } = await bulkMarkNoResponseAction(ids);
      picks.clear();
      if (!changed.length) return show('Nothing changed: only applications waiting to hear can be marked no response.');
      const skipped = ids.length - changed.length;
      show(`${plural(changed.length, 'job')} marked as no response.${skipped ? ` ${skipped} skipped.` : ''}`, () => undoMark(changed));
    });
  };

  const reopenNoResponse = () => {
    const ids = picks.ids;
    return run(async () => {
      optimistic({ ids, noResponseAt: null });
      const { reopened } = await bulkReopenNoResponseAction(ids);
      picks.clear();
      if (!reopened.length) return show('Nothing changed: those jobs are not marked as no response.');
      show(`${plural(reopened.length, 'job')} ${reopened.length === 1 ? 'is' : 'are'} waiting to hear again.`);
    });
  };

  const moveSelected = (to: Status, undated = false) => {
    const ids = picks.ids;
    return run(async () => {
      optimistic({ ids, status: to });
      const { moved } = await bulkMoveJobsAction(ids, to, undated);
      picks.clear();
      if (!moved.length) return show(`Nothing moved: ${ids.length === 1 ? 'it is' : 'they are'} already in ${STATUS_LABEL[to]}, or deleted.`);
      const skipped = ids.length - moved.length;
      show(`${plural(moved.length, 'job')} moved to ${STATUS_LABEL[to]}.${skipped ? ` ${skipped} skipped.` : ''}`, () => undoMoves(moved));
    });
  };

  const restoreDeleted = (ids: string[]) => run(async () => {
    const { restored } = await bulkRestoreJobsAction(ids);
    show(restored.length ? `Brought back ${plural(restored.length, 'job')}.` : 'Those jobs were added again, so nothing came back.');
  });

  const deleteSelected = () => {
    const ids = picks.ids;
    if (!confirm(`Delete ${plural(ids.length, 'job')}? Deleted jobs stay in Trash for ${TRASH_DAYS} days.`)) return;
    return run(async () => {
      optimistic({ ids, status: 'deleted' });
      const { deleted } = await bulkDeleteJobsAction(ids);
      picks.clear();
      if (deleted.length) show(`${plural(deleted.length, 'job')} deleted.`, () => restoreDeleted(deleted));
    });
  };

  return { busy, moveSelected, markNoResponse, reopenNoResponse, deleteSelected };
}
