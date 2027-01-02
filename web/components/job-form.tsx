'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useActionState } from 'react';
import type { Arrangement, Status } from '@shared/types';
import { ARRANGEMENT_LABEL, ARRANGEMENTS, STATUS_LABEL, STATUSES } from '@shared/types';
import type { FormResult } from '@/lib/actions';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import type { similarJobs } from '@/lib/jobs';
import { addJobAction, findSimilarJobsAction, saveJobAction } from '@/lib/actions';
import { Button } from '@/components/ui/button';

interface Values {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  notes: string;
  appliedOn: string;
  salary?: string;
  arrangement?: Arrangement | null;
  tags?: string[];
  favourite?: boolean;
}

interface Draft {
  url: string;
  company: string;
  title: string;
  location: string;
  appliedOn: string;
  notes: string;
  status: Status;
  salary: string;
  arrangement: Arrangement | '';
  tags: string;
  favourite: boolean;
}

type Similar = Awaited<ReturnType<typeof similarJobs>>;

/** `cancelHref` adds a Cancel link beside the submit button, for a page that holds nothing but the form. */
export function JobForm({ job, companies = [], cancelHref }: { job?: Values; companies?: string[]; cancelHref?: string }) {
  const [result, action, busy] = useActionState<FormResult | null, FormData>(
    (previous, form) => keepDraft(job ? saveJobAction(job.id, previous, form) : addJobAction(previous, form), { message: SAVE_FAILED }),
    null,
  );
  // Controlled, so a failed submit keeps everything the owner typed.
  const [draft, setDraft] = useState<Draft>(() => ({
    url: job?.url ?? '',
    company: job?.company ?? '',
    title: job?.title ?? '',
    location: job?.location ?? '',
    appliedOn: job?.appliedOn ?? '',
    notes: job?.notes ?? '',
    status: 'applied',
    salary: job?.salary ?? '',
    arrangement: job?.arrangement ?? '',
    tags: job?.tags?.join(', ') ?? '',
    favourite: job?.favourite ?? false,
  }));
  const [similar, setSimilar] = useState<Similar>([]);
  const [checkFailed, setCheckFailed] = useState(false);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    // Any change to the pair makes the old match — and its Add anyway marker — stale at once.
    if (key === 'company' || key === 'title') {
      setSimilar([]);
      setCheckFailed(false);
    }
    setDraft((current) => ({ ...current, [key]: value }));
  };

  useEffect(() => {
    if (job || !draft.company.trim() || !draft.title.trim()) {
      setSimilar([]);
      setCheckFailed(false);
      return;
    }
    let current = true;
    // Typing pauses rarely: one lookup when the owner stops, not one per keystroke.
    const timer = setTimeout(() => {
      findSimilarJobsAction(draft.company, draft.title)
        .then((found) => {
          if (!current) return;
          setSimilar(found);
          setCheckFailed(false);
        })
        .catch(() => current && setCheckFailed(true));
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [draft.company, draft.title, job]);

  return (
    // A saved job's values arrive as props; the key remounts the form when they change.
    <form action={action} className="job-form" key={job ? JSON.stringify(job) : 'new'}>
      <label className="field wide"><span>Link to the posting</span><input type="url" name="url" value={draft.url} onChange={(e) => set('url', e.target.value)} placeholder="https://" /></label>
      <label className="field">
        <span>Company</span>
        <input type="text" name="company" value={draft.company} onChange={(e) => set('company', e.target.value)} list="jobfill-companies" autoComplete="off" />
      </label>
      <label className="field">
        <span>Role</span>
        <input type="text" name="title" value={draft.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      {similar.length > 0 && (
        <>
          <input type="hidden" name="duplicate" value="ok" />
          <div className="prompt wide" role="note">
            <span>
              You already track {similar[0]!.company} — {similar[0]!.title}.{' '}
              <Link href={`/jobs/${similar[0]!.id}`}>Open it</Link> if this is the same application.
              {similar.length > 1 && ` ${similar.length - 1} more match too.`}
            </span>
            <span className="hint">Add anyway keeps this as a second application.</span>
          </div>
        </>
      )}
      {checkFailed && (
        <p className="hint wide" role="status">
          Couldn’t check for a similar job. You can still add this one.
        </p>
      )}
      <label className="field"><span>Location</span><input type="text" name="location" value={draft.location} onChange={(e) => set('location', e.target.value)} /></label>
      <label className="field"><span>Applied on</span><input type="date" name="appliedOn" value={draft.appliedOn} onChange={(e) => set('appliedOn', e.target.value)} /></label>
      <label className="field"><span>Salary</span><input type="text" name="salary" value={draft.salary} onChange={(e) => set('salary', e.target.value)} placeholder="80–95k €" /></label>
      <label className="field">
        <span>Work arrangement</span>
        <select name="arrangement" value={draft.arrangement} onChange={(e) => set('arrangement', e.target.value as Arrangement | '')}>
          <option value="">Not set</option>
          {ARRANGEMENTS.map((a) => <option key={a} value={a}>{ARRANGEMENT_LABEL[a]}</option>)}
        </select>
      </label>
      <label className="field wide">
        <span>Tags</span>
        <input type="text" name="tags" value={draft.tags} onChange={(e) => set('tags', e.target.value)} placeholder="Frontend, Berlin, Referral" />
      </label>
      <label className="check wide">
        <input type="checkbox" name="favourite" checked={draft.favourite} onChange={(e) => set('favourite', e.target.checked)} />
        <span>Favourite</span>
      </label>
      {!job && (
        <label className="field">
          <span>Status</span>
          <select name="status" value={draft.status} onChange={(e) => set('status', e.target.value as Status)}>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
      )}
      <label className="field wide"><span>Notes</span><textarea name="notes" rows={6} value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Recruiter’s name, salary range, follow-up dates" /></label>
      <div className="form-actions wide">
        <p role="status">{result?.message} {result?.jobId && <Link href={`/jobs/${result.jobId}`}>Open it</Link>}</p>
        {cancelHref && <Button asChild variant="quiet"><Link href={cancelHref}>Cancel</Link></Button>}
        <Button variant="primary" type="submit" disabled={busy}>
          {job ? (busy ? 'Saving…' : 'Save changes') : busy ? 'Adding…' : similar.length ? 'Add anyway' : 'Add job'}
        </Button>
      </div>
      <datalist id="jobfill-companies">
        {companies.map((company) => <option key={company} value={company} />)}
      </datalist>
    </form>
  );
}
