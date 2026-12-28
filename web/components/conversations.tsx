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
import { Button } from '@/components/ui/button';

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
}

/** Jobs that said yes so far, in the order they come: how long each took, and what comes next. */
export function InConversation({ jobs }: { jobs: Conversation[] }) {
  const expansion = useListExpansion();
  const kept = useKeptJobs();
  const { saving, finish } = useFinish();
  // A row just confirmed above already stands for its job, but a date is never hidden.
  const listed = jobs.filter((job) => job.next || !kept.has(job.id));
  if (!listed.length) return null;
  return (
    <HomeSection id="conversation" title="In conversation" count={listed.length}>
      <HomeRows id="conversation-list">
        {listed.slice(0, expansion.limit('conversation')).map((job) => {
          const name = job.company || job.title || 'Unnamed job';
          const { next } = job;
          const offer = job.status === 'offer';
          const interview = next?.kind === 'Interview';
          return (
            <AnswerRow
              key={job.id}
              name={name}
              sub={job.company && job.title}
              href={`/jobs/${job.id}`}
              busy={!!next && saving.has(next.id)}
              trail={<AnswerTrail applied={job.applied} answered={job.answered} outcome={job.status} label={ANSWER_LABEL[job.status]} />}
              act={(
                <>
                  {interview
                    ? !next.over && <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}?tab=prep`} aria-label={`Prepare, ${name}`}>Prepare</Link></Button>
                    : offer
                      ? <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}`} aria-label={`Open job, ${name}`}>Open job</Link></Button>
                      : <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}#schedule`} aria-label={`Add date, ${name}`}>Add date</Link></Button>}
                  {next?.now && (
                    <Button variant={next.over && !offer ? 'default' : 'quiet'} className={next.over && !offer ? 'h-8 px-3' : 'h-8'} disabled={saving.has(next.id)} aria-label={`Done: ${next.kind}, ${name}`}
                      onClick={() => finish({ id: next.id, kind: next.kind, name })}>Done</Button>
                  )}
                </>
              )}
            >
              <p data-attention={next?.over || undefined}>{next?.text ?? (offer ? 'Offer to decide on' : 'No interview date yet')}</p>
              <p>{next?.notes || (job.answered ? <>Answered <time dateTime={job.answered}>{job.ago}</time></> : 'Answer date unknown')}</p>
            </AnswerRow>
          );
        })}
      </HomeRows>
      <ShowMore listId="conversation-list" total={listed.length} expanded={expansion.isExpanded('conversation')} onToggle={() => expansion.toggle('conversation')} />
    </HomeSection>
  );
}
