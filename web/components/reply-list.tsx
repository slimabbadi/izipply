'use client';

import Link from 'next/link';
import { useState } from 'react';
import { STATUS_LABEL, type Status } from '@shared/types';
import { Fold, SelectionBar, useFoldExpand } from '@/components/bulk';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { DEFAULT_REVIEW_ACTIONS, ReviewEmail } from '@/components/review-email';
import { inviteDisagrees, settledKind, suggestedStatus } from '@shared/email-status';
import { READS_AS } from '@/lib/email-kinds';
import type { Choice, ReviewEmailActions } from '@/components/review-email';
import type { AcceptedReply } from '@/lib/bulk';
import { plural, useBulkTask, useIgnore } from '@/components/use-bulk';
import { bulkAcceptRepliesAction, bulkUndoAcceptedRepliesAction } from '@/lib/bulk-actions';
import { MAIL_SORTS, MAIL_STATUSES, filterItems, sortItems } from '@shared/list-view';
import { ListControls, listOptions } from '@shared-ui/ListControls';
import { useListView, useStaticListView } from '@/components/use-list-view';
import { useSelection } from '@shared-ui/useSelection';

type Reply = Parameters<typeof ReviewEmail>[0]['email'];
type Jobs = Parameters<typeof ReviewEmail>[0]['jobs'];

/** The actions the list runs. The app uses the server actions; the site hero passes local ones. */
export interface ReplyListActions extends ReviewEmailActions {
  acceptReplies: (items: unknown) => Promise<{ accepted: AcceptedReply[] }>;
  undoAcceptedReplies: (items: unknown) => Promise<{ restored: number }>;
}

const DEFAULT_ACTIONS: ReplyListActions = {
  ...DEFAULT_REVIEW_ACTIONS,
  acceptReplies: bulkAcceptRepliesAction,
  undoAcceptedReplies: bulkUndoAcceptedRepliesAction,
};

/** Opens the full reply cards when a compact row cannot be decided safely in place. */
function ReviewButton({ name }: { name: string }) {
  const expand = useFoldExpand();
  return (
    <button type="button" className="btn quiet" disabled={!expand} aria-label={`Review reply: ${name}`} onClick={() => expand?.()}>
      Review
    </button>
  );
}

type ReplyListProps = {
  emails: Reply[];
  jobs: (Jobs[number] & { company: string; title: string; location: string; notes: string })[];
  timeZone: string;
  mailbox: string;
  actions?: Partial<ReplyListActions>;
  /** Show the compact summary state; the public hero opts out to keep its copy short. */
  compact?: boolean;
};

function SyncedReplyList(props: ReplyListProps) {
  const listView = useListView('replies-');
  return <ReplyListContent {...props} listView={listView} />;
}

function StaticReplyList(props: ReplyListProps) {
  const listView = useStaticListView('replies-');
  return <ReplyListContent {...props} listView={listView} />;
}

/**
 * Replies to check, with the bulk actions. Accepting several at once files each under the job and
 * status shown on its own card, so it is the owner's confirmation, never a guess. A reply with no job
 * chosen, or one word matching reads differently, is left for a look of its own.
 */
export function ReplyList({ syncView = true, ...props }: ReplyListProps & {
  /** Static pages pass false so the address query never opts them out of prerendering. */
  syncView?: boolean;
}) {
  return syncView ? <SyncedReplyList {...props} /> : <StaticReplyList {...props} />;
}

function ReplyListContent({ emails, jobs, timeZone, mailbox, actions, compact: withCompact = true, listView }: ReplyListProps & { listView: ReturnType<typeof useListView> }) {
  const act = { ...DEFAULT_ACTIONS, ...actions };
  const { view, update, busy: viewBusy } = listView;
  const expansion = useListExpansion();
  const [chosen, setChosen] = useState<Record<string, Choice>>({});
  const choiceOf = (e: Reply): Choice => chosen[e.id] ?? { jobId: e.jobId ?? '', status: suggestedStatus(e) ?? '' };
  // Two readings disagree: never accepted in bulk or from the compact row, only on its own card.
  const needsLook = (e: Reply) => !!e.contradicts || inviteDisagrees(e);
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const rows = emails.map((email) => {
    const job = byId.get(choiceOf(email).jobId);
    return {
      ...email, company: job?.company || email.company, title: job?.title || email.title,
      location: job?.location, notes: job?.notes, text: [email.from, email.excerpt],
      status: suggestedStatus(email) ?? undefined, disputed: needsLook(email),
    };
  });
  const visible = sortItems(filterItems(rows, view, { timeZone, dateField: 'received' }), view.sort);
  const shown = visible.slice(0, expansion.limit('replies'));
  const picks = useSelection('replies', shown.map((e) => e.id));
  const picked = shown.filter((e) => picks.has(e.id));
  const ready = picked.filter((e) => choiceOf(e).jobId && !needsLook(e));
  const left = picked.length - ready.length;

  const ignoring = useIgnore('pending', (n) => plural(n, 'reply', 'replies'), picks.clear, act);
  const { busy: accepting, run, show } = useBulkTask();
  const busy = accepting || ignoring.busy;

  const undoAccept = (accepted: AcceptedReply[]) => run(async () => {
    const { restored } = await act.undoAcceptedReplies(accepted);
    show(`${plural(restored, 'reply', 'replies')} back in Replies to check.`);
  });

  const acceptItems = (items: { emailId: string; jobId: string; status: Status | null }[], clearPicks: boolean) => run(async () => {
    const { accepted } = await act.acceptReplies(items);
    if (clearPicks) picks.clear();
    const moved = accepted.filter((a) => a.moved).length;
    show(
      `${plural(accepted.length, 'reply', 'replies')} accepted${moved ? `, ${plural(moved, 'status', 'statuses')} changed` : ''}.`,
      accepted.length ? () => undoAccept(accepted) : undefined,
    );
  });

  const accept = () => acceptItems(
    ready.map((e) => ({ emailId: e.id, jobId: choiceOf(e).jobId, status: choiceOf(e).status || null })),
    true,
  );

  const acceptOne = (e: Reply) => {
    const choice = choiceOf(e);
    if (!choice.jobId || needsLook(e)) return;
    acceptItems([{ emailId: e.id, jobId: choice.jobId, status: choice.status || null }], false);
  };

  const compactSummary = shown.length ? (
    <ul className="list compact-list" aria-label="Replies summary">
      {shown.map((e) => {
        const choice = choiceOf(e);
        const status = choice.status || suggestedStatus(e);
        const canAccept = !!choice.jobId && !e.disputed;
        const name = [e.company, e.title].filter(Boolean).join(', ') || e.subject || 'No subject';
        return (
          <li key={e.id} data-flagged={e.disputed || undefined}>
            <span className="compact-main">
              <span className={`status s-${status || 'saved'}`}>{status ? STATUS_LABEL[status] : READS_AS[settledKind(e)]}</span>
              {choice.jobId
                ? <Link className="compact-name" href={`/jobs/${choice.jobId}`}>{name}</Link>
                : <span className="compact-name">{name}</span>}
            </span>
            <span className="compact-actions">
              {canAccept ? (
                <button type="button" className="btn primary" disabled={busy} onClick={() => acceptOne(e)}>Accept</button>
              ) : (
                <ReviewButton name={name} />
              )}
              <button type="button" className="btn" disabled={busy} onClick={() => ignoring.ignore([e.id], 1)}>Ignore</button>
            </span>
          </li>
        );
      })}
    </ul>
  ) : <p className="hint">No matches.</p>;

  const everyone = picks.count === shown.length;
  return (
    <Fold
      scope="today"
      id="replies"
      title="Replies to check"
      count={visible.length}
      compact={withCompact ? compactSummary : undefined}
      tools={shown.length > 1 && (
        <button type="button" className="btn quiet" onClick={everyone ? picks.clear : picks.selectAll}>
          {everyone ? 'Select none' : 'Select all'}
        </button>
      )}
    >
      <ListControls label="Search replies" placeholder="Search subject, company or role" view={view} update={update}
        count={visible.length} total={emails.length} noun="replies" busy={viewBusy} dates={['received']} statuses={MAIL_STATUSES}
        companies={listOptions(rows.map((e) => e.company))} sorts={MAIL_SORTS} defaultSort="Newest first"
        flags={['unsure', 'disputed', 'unnamed']} />
      <div id="today-replies-list" className="replies" aria-busy={busy || undefined} onKeyDown={picks.onKeyDown}>
        {shown.map((e) => (
          <ReviewEmail
            key={e.id}
            email={e}
            jobs={jobs}
            query={view.query}
            mailbox={mailbox}
            actions={act}
            pick={{
              selected: picks.has(e.id),
              choice: choiceOf(e),
              onPick: (range) => picks.toggle(e.id, range),
              onChoice: (choice) => setChosen((now) => ({ ...now, [e.id]: choice })),
            }}
          />
        ))}
      </div>
      <ShowMore listId="today-replies-list" total={visible.length} expanded={expansion.isExpanded('replies')} onToggle={() => expansion.toggle('replies')} />
      {picks.count > 0 && (
        <SelectionBar
          label="Selected replies"
          count={picks.count}
          total={shown.length}
          note={left ? `${plural(left, 'reply', 'replies')} won’t be accepted: no job chosen, or flagged. Check those one by one.` : undefined}
          onSelectAll={picks.selectAll}
          onClear={picks.clear}
        >
          <button type="button" className="btn" disabled={busy} onClick={() => ignoring.ignore(picks.ids, picks.count)}>Ignore {picks.count}</button>
          <button type="button" className="btn primary" disabled={busy || !ready.length} onClick={accept}>Accept {ready.length}</button>
        </SelectionBar>
      )}
    </Fold>
  );
}
