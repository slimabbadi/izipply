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
  /** The next interview on its schedule, drawn ready. `now` is overdue or today, so it can be ticked off here. */
  interview: { id: string; text: string; notes: string; over: boolean; now: boolean } | null;
  /** How long ago the answer came, mid-sentence. */
  ago: string;
}

/** Jobs that said yes so far: how long each took, and what comes next. */
export function InConversation({ jobs }: { jobs: Conversation[] }) {
  const expansion = useListExpansion();
  const kept = useKeptJobs();
  const { saving, finish } = useFinish();
  // A row just confirmed above already stands for its job, but an interview date is never hidden.
  const listed = jobs.filter((job) => job.interview || !kept.has(job.id));
  if (!listed.length) return null;
  return (
    <HomeSection id="conversation" title="In conversation" count={listed.length}>
      <HomeRows id="conversation-list">
        {listed.slice(0, expansion.limit('conversation')).map((job) => {
          const name = job.company || job.title || 'Unnamed job';
          const { interview } = job;
          return (
            <AnswerRow
              key={job.id}
              name={name}
              sub={job.company && job.title}
              href={`/jobs/${job.id}`}
              busy={!!interview && saving.has(interview.id)}
              trail={<AnswerTrail applied={job.applied} answered={job.answered} outcome={job.status} label={ANSWER_LABEL[job.status]} />}
              act={(
                <>
                  {interview && !interview.over && <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}?tab=prep`} aria-label={`Prepare, ${name}`}>Prepare</Link></Button>}
                  {interview?.now && (
                    <Button variant={interview.over ? 'default' : 'quiet'} className={interview.over ? 'h-8 px-3' : 'h-8'} disabled={saving.has(interview.id)} aria-label={`Done: Interview, ${name}`}
                      onClick={() => finish({ id: interview.id, kind: 'Interview', name })}>Done</Button>
                  )}
                  {!interview && (job.status === 'offer'
                    ? <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}`} aria-label={`Open job, ${name}`}>Open job</Link></Button>
                    : <Button asChild className="h-8 px-3"><Link href={`/jobs/${job.id}#schedule`} aria-label={`Add date, ${name}`}>Add date</Link></Button>)}
                </>
              )}
            >
              <p data-attention={interview?.over || undefined}>{interview?.text ?? (job.status === 'offer' ? 'Offer to decide on' : 'No interview date yet')}</p>
              <p>{interview?.notes || (job.answered ? <>Answered <time dateTime={job.answered}>{job.ago}</time></> : 'Answer date unknown')}</p>
            </AnswerRow>
          );
        })}
      </HomeRows>
      <ShowMore listId="conversation-list" total={listed.length} expanded={expansion.isExpanded('conversation')} onToggle={() => expansion.toggle('conversation')} />
    </HomeSection>
  );
}
