'use client';

import Link from 'next/link';
import type { Status } from '@shared/types';
import { AnswerRow } from '@/components/answer-row';
import { ANSWER_LABEL, AnswerTrail } from '@/components/answer-trail';
import { useKeptJobs } from '@/components/home-kept';
import { HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useFinish } from '@/components/today-schedule';
import { useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { addInvitationAction, dismissInvitationAction } from '@/lib/actions';
import type { NextStep } from '@/lib/next-step';

export interface Conversation {
  id: string;
  company: string;
  title: string;
  status: Status;
  /** Days in the owner's time zone. */
  applied: string | null;
  answered: string | null;
  /** The interview or offer deadline the row stands for, drawn ready. `over` is past, `now` is past or today, so it can be ticked off here. */
  next: { id: string; kind: string; text: string; notes: string; over: boolean; now: boolean } | null;
  /** How long ago the answer came, mid-sentence. */
  ago: string;
  step: NextStep;
  /** The interview a confirmed email offered, still not in the calendar. */
  invite: { uid: string; messageId: string; sequence: number; when: string } | null;
}

/** Jobs that said yes so far, in the order they come: how long each took, and what comes next. */
export function InConversation({ jobs }: { jobs: Conversation[] }) {
  const expansion = useListExpansion();
  const kept = useKeptJobs();
  const { saving, finish } = useFinish();
  const invites = useBulkTask();
  // A row just confirmed above already stands for its job, but a date is never hidden.
  const listed = jobs.filter((job) => job.next || !kept.has(job.id));
  if (!listed.length) return null;
  const answer = (job: Conversation, choice: 'add' | 'dismiss') => invites.run(async () => {
    const { uid, messageId, sequence } = job.invite!;
    const result = await (choice === 'add' ? addInvitationAction : dismissInvitationAction)({ uid, messageId, sequence });
    if (!result.ok) return invites.show(result.message, undefined, { failed: true });
    invites.show(choice === 'add' ? 'Interview added to your calendar.' : 'Interview offer dismissed.');
  }, [job.id]);
  return (
    <HomeSection id="conversation" title="In conversation" count={listed.length}>
      <HomeRows id="conversation-list">
        {listed.slice(0, expansion.limit('conversation')).map((job) => {
          const name = job.company || job.title || 'Unnamed job';
          const { next, step, invite } = job;
          const offer = step === 'decide';
          return (
            <AnswerRow
              key={job.id}
              name={name}
              sub={job.company && job.title}
              href={`/jobs/${job.id}`}
              busy={invites.saving.has(job.id) || (!!next && saving.has(next.id))}
              trail={<AnswerTrail applied={job.applied} answered={job.answered} outcome={job.status} label={ANSWER_LABEL[job.status]} />}
              act={(
                <>
                  {step === 'prepare' && <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}?tab=prep`} aria-label={`Prepare, ${name}`}>Prepare</Link></Button>}
                  {step === 'decide' && <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}`} aria-label={`Open job, ${name}`}>Open job</Link></Button>}
                  {step === 'add-date' && <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}#schedule`} aria-label={`Add date, ${name}`}>Add date</Link></Button>}
                  {invite && (
                    <>
                      <Button className="h-8 px-3" disabled={invites.saving.has(job.id)} aria-label={`Add to calendar, ${name}`} onClick={() => answer(job, 'add')}>Add to calendar</Button>
                      <Button variant="quiet" className="h-8" disabled={invites.saving.has(job.id)} aria-label={`Dismiss the invite, ${name}`} onClick={() => answer(job, 'dismiss')}>Dismiss</Button>
                    </>
                  )}
                  {next?.now && !invite && (
                    <Button variant={next.over && !offer ? 'default' : 'quiet'} className={next.over && !offer ? 'h-8 px-3' : 'h-8'} disabled={saving.has(next.id)} aria-label={`Done: ${next.kind}, ${name}`}
                      onClick={() => finish({ id: next.id, kind: next.kind, name })}>Done</Button>
                  )}
                </>
              )}
            >
              <p data-attention={!!invite || next?.over || undefined}>{invite ? `Interview ${invite.when}` : next?.text ?? (offer ? 'Offer to decide on' : 'No interview date yet')}</p>
              <p>{invite ? 'Not in your calendar yet' : next?.notes || (job.answered ? <>Answered <time dateTime={job.answered}>{job.ago}</time></> : 'Answer date unknown')}</p>
            </AnswerRow>
          );
        })}
      </HomeRows>
      <ShowMore listId="conversation-list" total={listed.length} expanded={expansion.isExpanded('conversation')} onToggle={() => expansion.toggle('conversation')} />
    </HomeSection>
  );
}
