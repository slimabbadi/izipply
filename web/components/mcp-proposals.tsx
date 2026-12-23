'use client';

import { HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { acceptProposalsAction, dismissProposalsAction } from '@/lib/actions';
import { bulkRestoreJobsAction } from '@/lib/bulk-actions';
import type { AcceptOutcome, PendingProposal, Refusal } from '@/lib/mcp/proposals';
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
/** Few enough that the applications under them stay in reach, and all that one button takes. */
const PREVIEW = 4;

/**
 * Writes an MCP client asked for. Nothing has happened yet: each row shows the whole change, and
 * only Accept applies it.
 */
export function McpProposals({ proposals }: { proposals: ProposalCard[] }) {
  const expansion = useListExpansion(PREVIEW);
  const shown = proposals.slice(0, expansion.limit('suggestions'));
  // Accepting together never deletes: a job only goes to Trash from its own row.
  const ready = shown.filter((p) => !p.problem && p.kind !== 'delete');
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
    show(
      `${plural(done.length, 'suggestion')} accepted.${skipped}`,
      deleted.length ? () => restore(deleted) : undefined,
    );
  };

  const accept = (ids: string[]) => run(async () => {
    const outcomes = await acceptProposalsAction(ids);
    report(outcomes);
  }, ids);

  const dismiss = (ids: string[]) => run(async () => {
    const dismissed = await dismissProposalsAction(ids);
    show(`${plural(dismissed.length, 'suggestion')} dismissed. Your jobs are unchanged.`);
  }, ids);

  return (
    <HomeSection id="suggestions" title="Agent suggestions" count={proposals.length} raised by={from}
      tool={ready.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" disabled={busy} onClick={() => accept(ready.map((p) => p.id))}>Accept {ready.length} suggestions</Button>
      )}
    >
      <HomeRows id="suggestions-list">
        {shown.map((p) => {
          const name = p.company || p.title || 'Unnamed job';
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
                  {p.changes.length > 0 && (
                    <dl className={styles.changes}>
                      {p.changes.map((change) => (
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
                  )}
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
    </HomeSection>
  );
}
