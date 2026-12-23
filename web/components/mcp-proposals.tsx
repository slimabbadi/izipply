'use client';

import { useId, useState } from 'react';
import { HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { acceptProposalsAction, dismissProposalsAction } from '@/lib/actions';
import { bulkRestoreJobsAction } from '@/lib/bulk-actions';
import type { AcceptOutcome, PendingProposal, Refusal } from '@/lib/mcp/proposals';
import { TRASH_DAYS } from '@/lib/trash';
import styles from './mcp-proposals.module.css';

export type ProposalCard = Omit<PendingProposal, 'createdAt' | 'appliedAt' | 'status'> & { when: string };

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

/**
 * Writes an MCP client asked for. Nothing has happened yet: each row shows the whole change, and
 * only Accept applies it. Accept all first lists every change it makes, the rows under Show more and
 * the jobs that go to Trash included.
 */
export function McpProposals({ proposals }: { proposals: ProposalCard[] }) {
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

  const restore = (ids: string[]) => run(async () => {
    const { restored } = await bulkRestoreJobsAction(ids);
    show(restored.length ? `Brought back ${plural(restored.length, 'job')}.` : 'Those jobs were added again, so nothing came back.');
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
    const trashed = done.filter((o) => o.kind === 'delete').length;
    const where = trashed && trashed < done.length ? ` ${plural(trashed, 'job is', 'jobs are')} in Trash.` : '';
    show(
      `${plural(done.length, 'suggestion')} accepted.${where}${skipped}`,
      deleted.length ? () => restore(deleted) : undefined,
    );
  };

  const accept = (ids: string[]) => run(async () => {
    const outcomes = await acceptProposalsAction(ids);
    report(outcomes);
  }, ids);

  const acceptAll = (all: ProposalCard[]) => {
    setReview(null);
    const ids = all.map((p) => p.id);
    run(async () => {
      report(await acceptProposalsAction(ids));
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

  return (
    <HomeSection id="suggestions" title="Agent suggestions" count={proposals.length} raised by={from}
      tool={ready.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" disabled={busy} aria-haspopup="dialog" onClick={() => { setReview(ready); setLeft(proposals.length - ready.length); }}>Accept all</Button>
      )}
    >
      <HomeRows id="suggestions-list">
        {shown.map((p) => {
          const name = nameOf(p);
          return (
            <HomeRow
              key={p.id}
              busy={saving.has(p.id)}
              name={name}
              // A role the suggestion changes is in the change itself, so it isn't said twice.
              sub={p.company && !p.changes.some((change) => change.label === 'Role') && p.title}
              href={p.jobId ? `/jobs/${p.jobId}` : undefined}
              what={<span className={styles.kind} data-kind={p.kind}>{KIND[p.kind]}</span>}
              when={p.when}
              note={(p.changes.length > 0 || p.reason || p.problem || !from) && (
                <>
                  {(p.reason || !from) && <p className={styles.reason}>{[!from && p.tokenName, p.reason].filter(Boolean).join(': ')}</p>}
                  <Changes changes={p.changes} />
                  {p.problem && <p className={styles.problem}>{PROBLEM[p.problem]}</p>}
                </>
              )}
              act={(
                <>
                  <Button variant={p.problem ? 'default' : 'quiet'} className={p.problem ? 'h-8 px-3' : 'h-8'} disabled={saving.has(p.id)} aria-label={`Dismiss: ${KIND[p.kind]}, ${name}`} onClick={() => dismiss([p.id])}>Dismiss</Button>
                  {!p.problem && <Button className="h-8 px-3" disabled={saving.has(p.id)} aria-label={`Accept: ${KIND[p.kind]}, ${name}`} onClick={() => accept([p.id])}>Accept</Button>}
                </>
              )}
            />
          );
        })}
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
  );
}
