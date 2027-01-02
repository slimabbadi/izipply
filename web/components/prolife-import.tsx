'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { STATUS_LABEL } from '@shared/types';
import { SectionCard } from '@/components/section-card';
import { Button } from '@/components/ui/button';
import { decideProlifeAction, type ProlifeDecisionInput } from '@/lib/prolife-actions';
import type { Match, Standing } from '@/lib/prolife/decide';

interface Details {
  digest: string;
  company: string;
  role: string;
  url: string;
  location: string;
  /** The day it was confirmed as sent, already worded. Null while it isn't. */
  sent: string | null;
  standing: Standing;
}

export interface ProlifeRow {
  issue: number;
  title: string;
  preparation: string | null;
  recruitment: string | null;
  problem: string | null;
  details: Details | null;
}

type Decision = ProlifeDecisionInput['decision'];
type Decide = (decision: Decision, done: string) => void;

const nameOf = (job: { company: string; title: string }) => [job.company, job.title].filter(Boolean).join(', ') || 'Untitled job';

const matchNote = (match: Match) =>
  match.trashed ? 'In Trash. Restore it there to link it.'
    : match.taken ? 'Already linked to another ProLife application.'
      : match.sameLink ? `Same posting, ${STATUS_LABEL[match.status]}` : `Same company and role, ${STATUS_LABEL[match.status]}`;

function Actions({ details, busy, decide }: { details: Details; busy: boolean; decide: Decide }) {
  const { standing, sent } = details;
  const name = nameOf({ company: details.company, title: details.role });
  switch (standing.kind) {
    case 'new': {
      const { matches } = standing;
      const tracked = matches.some((match) => match.sameLink && !match.trashed);
      const add = matches.length ? 'Add as a separate job' : sent ? 'Add as applied' : 'Save to board';
      return (
        <>
          {!tracked && (
            <Button
              disabled={busy}
              aria-label={`${add}: ${name}`}
              onClick={() => decide({ kind: 'add', seen: matches.map((match) => match.id) }, `${name} is on your board as ${sent ? 'applied' : 'saved'}.`)}
            >
              {add}
            </Button>
          )}
          <Button variant="quiet" disabled={busy} aria-label={`Dismiss ${name}`} onClick={() => decide({ kind: 'dismiss' }, `${name} is dismissed.`)}>Dismiss</Button>
        </>
      );
    }
    case 'linked':
      return (
        <>
          {standing.canApply && (
            <Button disabled={busy} aria-label={`Mark as applied: ${name}`} onClick={() => decide({ kind: 'apply' }, `${name} is marked as applied.`)}>Mark as applied</Button>
          )}
          <Button asChild><Link href={`/jobs/${standing.job.id}`} aria-label={`Open job: ${name}`}>Open job</Link></Button>
          <Button variant="quiet" disabled={busy} aria-label={`Unlink ${name}`} onClick={() => decide({ kind: 'reset' }, `${name} is unlinked. The job stays on your board.`)}>Unlink</Button>
        </>
      );
    case 'dismissed':
      return <Button disabled={busy} aria-label={`Bring back ${name}`} onClick={() => decide({ kind: 'reset' }, `${name} is back for review.`)}>Bring back</Button>;
    case 'trashed':
      return <Button asChild><Link href="/trash">Open Trash</Link></Button>;
    case 'erased':
      return null;
  }
}

const standingNote = (standing: Standing) => {
  switch (standing.kind) {
    case 'new': return null;
    case 'linked': return `On your board: ${STATUS_LABEL[standing.job.status]}.`;
    case 'dismissed': return 'You dismissed this. It comes back if ProLife confirms or changes it.';
    case 'trashed': return 'You moved this job to Trash, so it isn’t offered again.';
    case 'erased': return 'You deleted this job forever, so it can’t be added again.';
  }
};

/** One ProLife batch beside the board: each application waits for the owner's own decision. */
export function ProlifeImport({ batch, rows }: { batch: number; rows: ProlifeRow[] }) {
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);

  const run = (issue: number, digest: string): Decide => (decision, done) => start(async () => {
    setMessage(null);
    try {
      const result = await decideProlifeAction({ batch, issue, digest, decision });
      setMessage(result.ok ? { text: done } : { text: result.message, failed: true });
    } catch {
      setMessage({ text: 'That didn’t reach izipply. Check your connection and refresh before trying again.', failed: true });
    }
  });

  return (
    <>
      {message && <p className={message.failed ? 'problem' : 'hint'} role="status">{message.text}</p>}
      <SectionCard
        titleId="prolife-h"
        title="Applications"
        description="Only an application ProLife confirmed as sent can be added as applied. Dates and answers already on your board stay as they are."
        contentClassName="gap-0 p-0"
        aria-busy={busy || undefined}
      >
        {rows.map(({ issue, title, preparation, recruitment, problem, details }) => {
          const note = details && standingNote(details.standing);
          const matches = details?.standing.kind === 'new' ? details.standing.matches : [];
          return (
            <section
              key={issue}
              data-prolife-row={issue}
              aria-label={title}
              className="grid gap-x-4 gap-y-3 border-b border-border px-5 py-4 last:border-b-0 desk:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="grid min-w-0 content-start gap-0.5 [overflow-wrap:anywhere]">
                <h3 className="text-label font-semibold">{details ? details.company : title}</h3>
                {details && (
                  <p className="text-caption text-text-2">
                    <a href={details.url} target="_blank" rel="noreferrer">{details.role}</a>, {details.location}
                  </p>
                )}
                <p className="text-caption text-text-2">
                  {details && (details.sent ? `Sent ${details.sent}. ` : 'Not confirmed as sent. ')}
                  {preparation && `Preparation: ${preparation}. `}{recruitment && `Recruitment: ${recruitment}.`}
                </p>
                {note && <p className="text-caption text-text-3">{note}</p>}
                {problem && <p className="problem">{problem}</p>}
                {details?.sent && (
                  <p className="text-caption"><a href={`/api/prolife/resume?batch=${batch}&issue=${issue}`}>Download the résumé that was sent</a></p>
                )}
              </div>
              {details && (
                <div className="flex flex-wrap content-start gap-2">
                  <Actions details={details} busy={busy} decide={run(issue, details.digest)} />
                </div>
              )}
              {details && matches.length > 0 && (
                <div className="grid gap-2 rounded-md border border-border bg-control p-3 desk:col-span-2">
                  <p className="text-caption font-medium text-text-2">You may already track this</p>
                  {matches.map((match) => (
                    <div key={match.id} className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 text-caption [overflow-wrap:anywhere]">
                        {match.trashed ? nameOf(match) : <Link href={`/jobs/${match.id}`}>{nameOf(match)}</Link>}
                        <span className="block text-text-2">{matchNote(match)}</span>
                      </p>
                      {!match.trashed && !match.taken && (
                        <Button
                          disabled={busy}
                          aria-label={`Link to ${nameOf(match)}`}
                          onClick={() => run(issue, details.digest)({ kind: 'link', jobId: match.id }, `Linked to ${nameOf(match)}. The job wasn’t changed.`)}
                        >
                          Link to this job
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </SectionCard>
    </>
  );
}
