'use client';

import { useActionState, useEffect, useOptimistic, useState } from 'react';
import { HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ScheduleForm } from '@/components/job-schedule';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useSingleNoResponse } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { addActivityAction, type FormResult } from '@/lib/actions';

export interface QuietJob {
  id: string;
  company: string;
  title: string;
  /** Days since it was sent, or since the last follow-up. */
  days: number;
  followedUp: boolean;
}

/**
 * Applications past the follow-up threshold with no answer and nothing planned, longest wait first.
 * The owner plans a follow-up or closes the job as no response; either way the row has done its work.
 */
export function QuietJobs({ jobs, today }: { jobs: QuietJob[]; today: string }) {
  const expansion = useListExpansion(5);
  const [listed, optimistic] = useOptimistic(jobs, (list, closed: string[]) => list.filter((job) => !closed.includes(job.id)));
  const closing = useSingleNoResponse((change) => {
    if ('noResponseAt' in change && change.noResponseAt !== null) optimistic(change.ids);
  });
  if (!listed.length) return null;
  return (
    <HomeSection id="quiet" title="No answer yet" count={listed.length}>
      <HomeRows id="quiet-list">
        {listed.slice(0, expansion.limit('quiet')).map((job) => (
          <QuietRow key={job.id} job={job} today={today} onClose={() => closing.mark(job.id, job.company || job.title || 'Job')} />
        ))}
      </HomeRows>
      <ShowMore listId="quiet-list" total={listed.length} preview={5} expanded={expansion.isExpanded('quiet')} onToggle={() => expansion.toggle('quiet')} />
    </HomeSection>
  );
}

function QuietRow({ job, today, onClose }: { job: QuietJob; today: string; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [result, action, saving] = useActionState<FormResult | null, FormData>(addActivityAction.bind(null, job.id), null);
  const name = job.company || job.title || 'Unnamed job';

  // A saved follow-up closes the form; the item appears under Coming up.
  useEffect(() => {
    if (result?.ok) setOpen(false);
  }, [result]);

  return (
    <HomeRow
      dated
      name={name}
      sub={job.company && job.title}
      href={`/jobs/${job.id}`}
      what={<><strong data-attention>{job.days} days</strong><span>{job.followedUp ? 'since you followed up' : 'since you applied'}</span></>}
      act={(
        <>
          <Button className="h-8 px-3" aria-expanded={open} aria-label={`Follow up with ${name}`} onClick={() => setOpen(!open)}>Follow up</Button>
          <Button variant="quiet" className="h-8" data-lead aria-label={`Close ${name} as no response`} onClick={onClose}>No response</Button>
        </>
      )}
      wide={open && <ScheduleForm action={action} busy={saving} today={today} submit="Schedule" result={result?.ok ? null : result} />}
    />
  );
}
