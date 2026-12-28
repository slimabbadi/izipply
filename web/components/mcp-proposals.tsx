'use client';

import { Mail } from 'lucide-react';
import { useId, useState } from 'react';
import { AddedForYou, type AddedItem } from '@/components/added-for-you';
import { FoundEvidence } from '@/components/found-applications';
import { HomeOpener, HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { acceptProposalsAction, dismissProposalsAction, separateReceiptsAction, undoAdditionsAction } from '@/lib/actions';
import { bulkRestoreJobsAction } from '@/lib/bulk-actions';
import type { AcceptOutcome, PendingProposal, Receipts, Refusal } from '@/lib/mcp/proposals';
import { STATUS_LABEL } from '@shared/types';
import { TRASH_DAYS } from '@/lib/trash';
import styles from './mcp-proposals.module.css';

export type ProposalCard = Omit<PendingProposal, 'createdAt' | 'appliedAt' | 'separated'> & {
  when: string;
  /** The employer's receipt for this application, waiting in the mail. */
  receipt?: { ids: string[] };
};

const KIND: Record<ProposalCard['kind'], string> = { add: 'Add this job', edit: 'Change this job', delete: 'Move to Trash' };

const PROBLEM: Record<NonNullable<ProposalCard['problem']>, string> = {
  changed: 'The job changed after this was suggested, so it can’t be accepted. Dismiss it, or ask the agent again.',
  gone: 'This job is no longer on your list, so this can’t be accepted. Dismiss it.',
  unreadable: 'This suggestion can’t be read. Dismiss it.',
};

const REFUSED: Record<Refusal, string> = {
  handled: 'it was already decided, or the agent replaced it',
  stale: 'the job changed after it was suggested',
  gone: 'the job is no longer on your list',
  duplicate: 'that job is already on your list',
  unreadable: 'it can’t be read',
};

const Value = ({ as: Tag, text }: { as: 'del' | 'ins'; text: string }) => (
  <span className={styles.value}>
    {text ? <Tag>{text}</Tag> : <span className={styles.empty}>empty</span>}
  </span>
);

/** From this many ready suggestions on, one button accepts them together. */
const TOGETHER = 4;
/** Few enough that the applications under them stay in reach. */
const PREVIEW = 4;

const nameOf = (p: ProposalCard) => p.company || p.title || 'Unnamed job';

/** Every value a suggestion changes, whole. */
function Changes({ changes }: { changes: ProposalCard['changes'] }) {
  if (!changes.length) return null;
  return (
    <dl className={styles.changes}>
      {changes.map((change) => (
        <div key={change.label} className={styles.change}>
          <dt>{change.label}</dt>
          <dd data-replaces={change.before !== null || undefined}>
            {change.before !== null && (
              <>
                <Value as="del" text={change.before} />
                <span className={styles.arrow} role="img" aria-label="changes to">→</span>
              </>
            )}
            <Value as="ins" text={change.after} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Accept all's groups, what is lost first. */
const GROUPS: { kind: ProposalCard['kind']; title: string }[] = [
  { kind: 'delete', title: 'Move to Trash' },
  { kind: 'edit', title: 'Change' },
  { kind: 'add', title: 'Add' },
];

const receiptsOf = (cards: ProposalCard[]): Receipts =>
  Object.fromEntries(cards.flatMap((card) => (card.receipt ? [[card.id, card.receipt.ids]] : [])));

/** What an addition's row says about the employer's side. Without a mailbox nobody knows. */
function Move({ card, mailbox }: { card: ProposalCard; mailbox: string }) {
  if (card.receipt) return <span className={styles.receipt}><Mail size={14} aria-hidden />Receipt</span>;
  if (card.kind === 'add' && card.status && card.status !== 'applied') return <>Add as {STATUS_LABEL[card.status].toLowerCase()}</>;
  if (card.kind === 'add' && card.status && mailbox) return <>No receipt yet</>;
  return <span className={styles.kind} data-kind={card.kind}>{KIND[card.kind]}</span>;
}

/**
 * Writes an MCP client asked for. Nothing has happened yet: only Accept applies a change, and the row shows all of
 * it. A new application takes one line, with its details and the employer's receipt behind Details, because adding
 * it has an Undo. Accept all first lists every change it makes, the rows under Show more and the jobs that go to
 * Trash included. What the owner lets an agent add by itself is said on top.
 */
export function McpProposals({ proposals, mailbox, added = [] }: { proposals: ProposalCard[]; mailbox: string; added?: AddedItem[] }) {
  const expansion = useListExpansion(PREVIEW);
  const shown = proposals.slice(0, expansion.limit('suggestions'));
  const ready = proposals.filter((p) => !p.problem);
  // What the dialog lists is what it accepts: a suggestion that arrives while it is open waits for its own decision.
  const [review, setReview] = useState<ProposalCard[] | null>(null);
  const [left, setLeft] = useState(0);
  const titleId = useId();
  // One agent is named once, in the heading; several are named on their rows.
  const agents = new Set(proposals.map((p) => p.tokenName));
  const from = agents.size === 1 ? [...agents][0] : '';
  const { busy, saving, run, show } = useBulkTask();
  const onlyAdds = proposals.every((p) => p.kind === 'add');
  // The same sentence on every row is said once.
  const shared = onlyAdds && proposals.length > 1 && from && proposals.every((p) => p.reason === proposals[0]!.reason) ? proposals[0]!.reason : '';

  const restore = (ids: string[]) => run(async () => {
    const { restored } = await bulkRestoreJobsAction(ids);
    show(restored.length ? `Brought back ${plural(restored.length, 'job')}.` : 'Those jobs were added again, so nothing came back.');
  });

  const takeBack = (ids: string[]) => run(async () => {
    const { undone } = await undoAdditionsAction(ids, 'pending');
    const left = ids.length - undone.length;
    show(`Took ${plural(undone.length, 'application')} off the board again.${left ? ` ${left} changed since, so ${left === 1 ? 'it stays' : 'they stay'}.` : ''}`);
  });

  const report = (outcomes: AcceptOutcome[]) => {
    const done = outcomes.flatMap((o) => (o.ok ? [o] : []));
    const refused = outcomes.flatMap((o) => (o.ok ? [] : [o.reason]));
    if (!done.length) {
      const why = new Set(refused).size === 1 ? `: ${REFUSED[refused[0]]}` : '';
      return show(`Nothing accepted${why}.`, undefined, { failed: true });
    }
    const skipped = refused.length ? ` ${refused.length} couldn’t be applied.` : '';
    // Undo only when every accepted change is a deletion, so it never leaves half of them in place.
    const deleted = done.every((o) => o.kind === 'delete') ? done.map((o) => o.jobId) : [];
    // The same goes for additions: one that completed a job already there has nothing to take back.
    const fresh = done.every((o) => o.kind === 'add' && !o.joined) ? done.map((o) => o.id) : [];
    const trashed = done.filter((o) => o.kind === 'delete').length;
    const where = trashed && trashed < done.length ? ` ${plural(trashed, 'job is', 'jobs are')} in Trash.` : '';
    show(
      done.every((o) => o.kind === 'add')
        ? `${plural(done.length, 'application')} added to the board.${skipped}`
        : `${plural(done.length, 'suggestion')} accepted.${where}${skipped}`,
      deleted.length ? () => restore(deleted) : fresh.length ? () => takeBack(fresh) : undefined,
    );
  };

  const accept = (card: ProposalCard) => run(async () => {
    report(await acceptProposalsAction([card.id], receiptsOf([card])));
  }, [card.id]);

  const acceptAll = (all: ProposalCard[]) => {
    setReview(null);
    const ids = all.map((p) => p.id);
    run(async () => {
      report(await acceptProposalsAction(ids, receiptsOf(all)));
      // The button that had the focus goes with the last suggestion.
      const focused = document.activeElement;
      if (focused && focused !== document.body && !focused.matches(':disabled')) return;
      const heading = document.querySelector<HTMLElement>('main h1');
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }, ids);
  };

  const dismiss = (ids: string[]) => run(async () => {
    const dismissed = await dismissProposalsAction(ids);
    show(`${plural(dismissed.length, 'suggestion')} dismissed. Your jobs are unchanged.`);
  }, ids);

  const separate = (card: ProposalCard) => run(async () => {
    await separateReceiptsAction(card.id, card.receipt!.ids);
    show('The email has its own row again, in Found in your email.');
  }, [card.id]);

  const all = () => {
    // New applications can be taken back together, so they need no list first.
    if (ready.every((p) => p.kind === 'add')) return acceptAll(ready);
    setReview(ready);
    setLeft(proposals.length - ready.length);
  };

  if (!proposals.length) return <AddedForYou items={added} />;
  return (
    <>
    <AddedForYou items={added} />
    <HomeSection id="suggestions" title="Agent suggestions" count={proposals.length} raised by={from}
      tool={ready.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" disabled={busy} aria-haspopup={onlyAdds ? undefined : 'dialog'} onClick={all}>{onlyAdds ? `Add all ${ready.length}` : 'Accept all'}</Button>
      )}
    >
      {shared && <p className={styles.shared}>{shared}</p>}
      <HomeRows id="suggestions-list">
        {shown.map((p) => (
          <SuggestionRow
            key={p.id}
            card={p}
            mailbox={mailbox}
            saving={saving.has(p.id)}
            from={from ? '' : p.tokenName}
            reason={shared ? '' : p.reason}
            onAccept={() => accept(p)}
            onDismiss={() => dismiss([p.id])}
            onSeparate={() => separate(p)}
          />
        ))}
      </HomeRows>
      <ShowMore listId="suggestions-list" preview={PREVIEW} total={proposals.length} expanded={expansion.isExpanded('suggestions')} onToggle={() => expansion.toggle('suggestions')} />
      <Dialog
        open={!!review}
        titleId={titleId}
        title={`Accept all ${review?.length ?? 0} suggestions?`}
        hint={[
          review?.some((p) => p.kind === 'delete') && `Jobs in Trash can be brought back for ${TRASH_DAYS} days.`,
          review?.some((p) => p.kind !== 'delete') && 'Other changes have no Undo.',
          left > 0 && `${left} more can’t be accepted and ${left === 1 ? 'stays' : 'stay'} on Home.`,
        ].filter(Boolean).join(' ')}
        onClose={() => setReview(null)}
        foot={(
          <span>
            <Button onClick={() => setReview(null)}>Cancel</Button>
            <Button variant="primary" onClick={() => review && acceptAll(review)}>Accept {review?.length}</Button>
          </span>
        )}
      >
        {review && GROUPS.map(({ kind, title }) => {
          const group = review.filter((p) => p.kind === kind);
          return group.length > 0 && (
            <section key={kind} aria-label={`${title} ${group.length}`}>
              <h3 className={styles.group} data-kind={kind}>{title} <span>{group.length}</span></h3>
              <ul className={styles.review}>
                {group.map((p) => (
                  <li key={p.id}>
                    <p className={styles.who}>{nameOf(p)}{p.company && p.title && <span>{p.title}</span>}</p>
                    <Changes changes={p.changes} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </Dialog>
    </HomeSection>
    </>
  );
}

function SuggestionRow({ card, mailbox, saving, from, reason, onAccept, onDismiss, onSeparate }: {
  card: ProposalCard;
  mailbox: string;
  saving: boolean;
  /** The agent, when the heading doesn't name it. */
  from: string;
  reason: string;
  onAccept: () => void;
  onDismiss: () => void;
  onSeparate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const name = nameOf(card);
  const add = card.kind === 'add';
  // An application folds to one line. Notes are the agent's own words, so they are read before adding. A suggestion
  // that can't be accepted folds too: its line says why, and what it would have changed waits behind Details.
  const dead = !!card.problem;
  const visible = dead ? [] : add ? card.changes.filter((change) => change.label === 'Notes') : card.changes;
  const why = [from, reason].filter(Boolean).join(': ');
  const folded = dead ? card.changes.length > 0 || !!why : add;
  const verb = add ? 'Add' : 'Accept';
  return (
    <HomeRow
      busy={saving}
      name={name}
      // A role the suggestion changes is in the change itself, so it isn't said twice.
      sub={card.company && !card.changes.some((change) => change.label === 'Role') && card.title}
      href={card.jobId ? `/jobs/${card.jobId}` : undefined}
      what={<Move card={card} mailbox={mailbox} />}
      when={card.when}
      note={card.problem ? <p className={styles.problem}>{PROBLEM[card.problem]}</p> : (visible.length > 0 || why) && (
        <>
          {why && <p className={styles.reason}>{why}</p>}
          <Changes changes={visible} />
        </>
      )}
      act={(
        <>
          {folded && <HomeOpener open={open} panel={panel} onToggle={() => setOpen(!open)} label={`${open ? 'Close' : 'Details'}: ${name}`}>{open ? 'Close' : 'Details'}</HomeOpener>}
          <Button variant={card.problem ? 'default' : 'quiet'} className={card.problem ? 'h-8 px-3' : 'h-8'} disabled={saving} aria-label={`Dismiss: ${KIND[card.kind]}, ${name}`} onClick={onDismiss}>Dismiss</Button>
          {!card.problem && <Button className="h-8 px-3" disabled={saving} aria-label={`${verb}: ${KIND[card.kind]}, ${name}`} onClick={onAccept}>{verb}</Button>}
        </>
      )}
      wide={open && folded && (
        <div id={panel} className={styles.details}>
          {dead && why && <p className={styles.reason}>{why}</p>}
          <Changes changes={card.changes} />
          {card.receipt && (
            <>
              <FoundEvidence key={card.receipt.ids.join('|')} ids={card.receipt.ids} mailbox={mailbox} status="applied" />
              <p className={styles.apart}>
                Adding files {card.receipt.ids.length === 1 ? 'this email' : 'these emails'} under the job.{' '}
                <Button variant="quiet" className="h-8" disabled={saving} onClick={onSeparate}>Not this application</Button>
              </p>
            </>
          )}
        </div>
      )}
    />
  );
}
