'use client';

import { Fold, PickBox, SelectionBar } from '@/components/bulk';
import { JobBasics } from '@/components/job-basics';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask } from '@/components/use-bulk';
import { acceptProposalsAction, dismissProposalsAction } from '@/lib/actions';
import { bulkRestoreJobsAction } from '@/lib/bulk-actions';
import type { JobBasicsData } from '@/lib/job-basics';
import type { AcceptOutcome, PendingProposal, Refusal } from '@/lib/mcp/proposals';
import { useSelection } from '@shared-ui/useSelection';
import styles from './mcp-proposals.module.css';

export type ProposalCard = Omit<PendingProposal, 'createdAt'> & { when: string; basics: JobBasicsData };

const KIND: Record<ProposalCard['kind'], string> = { add: 'Add', edit: 'Edit', delete: 'Soft-delete' };

const PROBLEM: Record<NonNullable<ProposalCard['problem']>, string> = {
  changed: 'Out of date: the job changed after this was suggested, so it can’t be accepted. Dismiss it, or ask the agent again.',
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

/**
 * Writes an MCP client asked for. Nothing has happened yet: each card shows the whole change, and
 * only Accept applies it.
 */
export function McpProposals({ proposals }: { proposals: ProposalCard[] }) {
  const expansion = useListExpansion();
  const shown = proposals.slice(0, expansion.limit('suggestions'));
  const picks = useSelection('suggestions', shown.map((p) => p.id));
  const picked = shown.filter((p) => picks.has(p.id));
  const ready = picked.filter((p) => !p.problem);
  const left = picked.length - ready.length;
  const deletions = ready.filter((p) => p.kind === 'delete').length;
  const { busy, run, show } = useBulkTask();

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
    show(
      `${plural(done.length, 'suggestion')} accepted.${skipped}`,
      deleted.length ? () => restore(deleted) : undefined,
    );
  };

  const accept = (ids: string[]) => run(async () => {
    const outcomes = await acceptProposalsAction(ids);
    picks.clear();
    report(outcomes);
  });

  const dismiss = (ids: string[]) => run(async () => {
    const dismissed = await dismissProposalsAction(ids);
    picks.clear();
    show(`${plural(dismissed.length, 'suggestion')} dismissed. Your jobs are unchanged.`);
  });

  const compact = shown.length ? (
    <ul className="list compact-list" aria-label="Agent suggestions summary">
      {shown.map((p) => {
        const name = [p.company, p.title].filter(Boolean).join(', ') || 'Unnamed job';
        return (
          <li key={p.id} data-flagged={p.problem ? true : undefined}>
            <span className="compact-main">
              <span className="compact-name">{KIND[p.kind]}: {name}</span>
            </span>
            <span className="compact-actions">
              <button type="button" className="btn" disabled={busy} onClick={() => dismiss([p.id])}>Dismiss</button>
              <button type="button" className="btn primary" disabled={busy || !!p.problem}
                title={p.problem ? PROBLEM[p.problem] : undefined} onClick={() => accept([p.id])}>
                Accept
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  ) : <p className="hint">No suggestions.</p>;

  const everyone = picks.count === shown.length;
  return (
    <Fold
      scope="today"
      id="suggestions"
      title="Agent suggestions"
      count={proposals.length}
      compact={compact}
      hint="Changes an agent asked for. Nothing changes until you accept."
      tools={shown.length > 1 && (
        <button type="button" className="btn quiet" onClick={everyone ? picks.clear : picks.selectAll}>
          {everyone ? 'Select none' : 'Select all'}
        </button>
      )}
    >
      <div id="today-suggestions-list" className="replies" aria-busy={busy || undefined} onKeyDown={picks.onKeyDown}>
        {shown.map((p) => {
          const name = [p.company, p.title].filter(Boolean).join(', ') || 'Unnamed job';
          return (
            <article key={p.id} className="reply" data-selected={picks.has(p.id) || undefined} data-flagged={p.problem ? true : undefined}>
              <header>
                <div className="lead">
                  <PickBox checked={picks.has(p.id)} label={`Select ${KIND[p.kind].toLowerCase()} for ${name}`} onPick={(range) => picks.toggle(p.id, range)} />
                  <h4>{KIND[p.kind]}</h4>
                </div>
                <span className="when">{p.tokenName ? `${p.tokenName}, ` : ''}{p.when}</span>
              </header>
              {p.basics.company || p.basics.title || p.basics.status || p.basics.applied || p.basics.reply ? (
                <JobBasics {...p.basics} href={p.jobId ? `/jobs/${p.jobId}` : undefined} />
              ) : (
                <p className="subject">Unnamed job</p>
              )}
              {p.reason && <p className={styles.reason}>Agent’s reason: “{p.reason}”</p>}
              {p.changes.length > 0 && (
                <dl className={styles.changes}>
                  {p.changes.map((change) => (
                    <div key={change.label} className={styles.change}>
                      <dt>{change.label}</dt>
                      <dd>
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
              )}
              {p.kind === 'delete' && !p.problem && (
                <p className="hint">Takes it off the board and syncs the deletion to the extension. Its history and matched emails stay.</p>
              )}
              {p.problem && <p className="flag">{PROBLEM[p.problem]}</p>}
              <div className={`decide ${styles.foot}`}>
                <div className="decide-actions">
                  <button type="button" className="btn" disabled={busy} onClick={() => dismiss([p.id])}>Dismiss</button>
                  <button type="button" className="btn primary" disabled={busy || !!p.problem} onClick={() => accept([p.id])}>Accept</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <ShowMore listId="today-suggestions-list" total={proposals.length} expanded={expansion.isExpanded('suggestions')} onToggle={() => expansion.toggle('suggestions')} />
      {picks.count > 0 && (
        <SelectionBar
          label="Selected suggestions"
          count={picks.count}
          total={shown.length}
          note={[
            left ? `${plural(left, 'suggestion')} can’t be accepted.` : '',
            deletions ? `Accepting soft-deletes ${plural(deletions, 'job')}.` : '',
          ].filter(Boolean).join(' ') || undefined}
          onSelectAll={picks.selectAll}
          onClear={picks.clear}
        >
          <button type="button" className="btn" disabled={busy} onClick={() => dismiss(picks.ids)}>Dismiss {picks.count}</button>
          <button type="button" className="btn primary" disabled={busy || !ready.length} onClick={() => accept(ready.map((p) => p.id))}>Accept {ready.length}</button>
        </SelectionBar>
      )}
    </Fold>
  );
}
