'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { inviteDisagrees, kindStatus, settledKind } from '@shared/email-status';
import { kindLabel } from '@shared/notifications';
import type { Status } from '@shared/types';
import { STATUS_LABEL } from '@shared/types';
import { Highlight } from '@shared-ui/ListControls';
import { PickBox } from '@/components/bulk';
import { InterviewInvite } from '@/components/interview-invite';
import { JobBasics } from '@/components/job-basics';
import { duringListMutation } from '@/components/use-list-view';
import type { InvitationView } from '@/lib/invitation-view';
import { READS_AS } from '@/lib/email-kinds';
import { acceptEmailAction } from '@/lib/actions';
import { bulkIgnoreEmailsAction, bulkRestoreIgnoredAction } from '@/lib/bulk-actions';
import type { Waiting } from '@/lib/bulk';
import { gmailMessageUrl } from '@/lib/gmail-link';
import { plural, useIgnore } from '@/components/use-bulk';
import type { JobBasicsData } from '@/lib/job-basics';
import type { EmailKind } from '@/lib/db/schema';

export interface Choice {
  jobId: string;
  status: Status | '';
}

/** The actions a review card runs. The app uses the server actions; the site hero passes local ones. */
export interface ReviewEmailActions {
  acceptEmail: (emailId: string, jobId: string, status: Status | null) => Promise<void>;
  ignoreEmails: (emailIds: string[], from: Waiting) => Promise<{ ignored: string[] }>;
  restoreIgnored: (emailIds: string[], to: Waiting) => Promise<{ restored: number }>;
}

export const DEFAULT_REVIEW_ACTIONS: ReviewEmailActions = {
  acceptEmail: acceptEmailAction,
  ignoreEmails: bulkIgnoreEmailsAction,
  restoreIgnored: bulkRestoreIgnoredAction,
};

interface Props {
  email: {
    id: string;
    from: string;
    subject: string;
    excerpt: string;
    kind: EmailKind;
    /** The email carries a calendar invitation, whether or not it can still be added. */
    invited: boolean;
    jobId: string | null;
    /** The model wasn't sure. */
    unsure: boolean;
    reason: string;
    /** What word matching found, when it disagrees with the model. */
    contradicts: { kind: EmailKind; phrase: string } | null;
    when: string;
    company: string;
    title: string;
    receivedAt: number;
    /** The stored excerpt stopped at the cap, so the rest is only in Gmail. */
    partial: boolean;
    /** Interview offers from real calendar data on this message, when its job is live. */
    invites?: InvitationView[];
  };
  jobs: { id: string; label: string; status: Status; basics: JobBasicsData }[];
  query: string;
  /** The connected Gmail address, so the link opens that mailbox. Empty when none is connected. */
  mailbox: string;
  pick: { selected: boolean; choice: Choice; onPick: (range: boolean) => void; onChoice: (choice: Choice) => void };
  actions?: Partial<ReviewEmailActions>;
}


const OUTCOMES: Status[] = ['applied', 'interviewing', 'offer', 'rejected'];

export function ReviewEmail({ email, jobs, pick, query, mailbox, actions }: Props) {
  const { jobId, status } = pick.choice;
  const act = { ...DEFAULT_REVIEW_ACTIONS, ...actions };
  const [failed, setFailed] = useState(false);
  const [accepting, start] = useTransition();
  // Ignoring goes through the same Undo toast as ignoring several replies.
  const ignoring = useIgnore('pending', (n) => plural(n, 'reply', 'replies'), () => undefined, act);
  const busy = accepting || ignoring.busy;
  const quote = useRef<HTMLQuoteElement>(null);
  const quoteId = useId();
  const [expanded, setExpanded] = useState(false);
  // Whether the two-line clamp is actually hiding something. Kept while open so the way back stays.
  const [clamped, setClamped] = useState(false);

  useEffect(() => {
    const node = quote.current;
    if (!node || expanded) return;
    const measure = () => setClamped(node.scrollHeight > node.clientHeight + 1);
    measure();
    // The card narrows on a phone and a webfont can arrive after the first paint, so measure again then.
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [expanded, email.excerpt]);

  const run = (action: () => Promise<void>) =>
    start(async () => {
      setFailed(false);
      try {
        await duringListMutation(action);
      } catch {
        setFailed(true);
      }
    });

  const job = jobs.find((j) => j.id === jobId);
  const changes = job && status && job.status !== status;
  const kind = settledKind(email);
  const tone = kindStatus(kind);
  const mixed = inviteDisagrees(email);

  return (
    <article className="reply" aria-busy={busy || undefined} data-flagged={email.contradicts || mixed ? true : undefined} data-selected={pick.selected || undefined}>
      <header>
        <div className="lead">
          <PickBox checked={pick.selected} label={`Select reply: ${email.subject || 'No subject'}`} onPick={pick.onPick} />
          <p className={`status s-${tone}`}>
            {kindLabel({ kind, unsure: email.unsure })}
          </p>
        </div>
        <span className="when">{email.when}</span>
      </header>
      {job ? (
        <JobBasics {...job.basics} />
      ) : (email.company || email.title) ? (
        <JobBasics company={email.company} title={email.title} />
      ) : null}
      <h4 className="subject"><Highlight text={email.subject || 'No subject'} query={query} /></h4>
      <p className="from">{email.from}</p>
      {email.invites?.map((invite) => <InterviewInvite key={invite.uid} invite={invite} />)}
      {mixed && (
        <p className="flag">
          The text reads as {READS_AS[email.kind].toLowerCase()}, but this email carries a calendar invitation. Check
          the email before deciding.
        </p>
      )}
      {email.contradicts && (
        <p className="flag">
          Word matching reads this as {READS_AS[email.contradicts.kind].toLowerCase()}, from “
          {email.contradicts.phrase.replace(' * ', ' … ')}”. Check the email before deciding.
        </p>
      )}
      {email.unsure && (email.reason || !mixed) && (
        <p className="hint">
          {email.reason
            ? `The model wasn’t sure: ${email.reason}`
            : 'The model wasn’t sure what this is. Check the email before deciding.'}
        </p>
      )}
      {email.reason && !email.unsure && <p className="hint">{email.reason}</p>}
      <div className="reply-excerpt">
        <blockquote ref={quote} id={quoteId} data-open={expanded || undefined}>{email.excerpt}</blockquote>
        {email.partial && <p className="hint">The saved excerpt is shortened. Open in Gmail for the full message.</p>}
        <div className="row">
          {clamped && (
            <button type="button" className="btn quiet" aria-expanded={expanded} aria-controls={quoteId} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
          <a className="btn quiet" href={gmailMessageUrl(email.id, mailbox)} target="_blank" rel="noopener noreferrer">
            Open in Gmail
          </a>
        </div>
      </div>
      <div className="decide">
        <label className="field">
          <span>Job</span>
          <select value={jobId} onChange={(e) => pick.onChoice({ jobId: e.target.value, status })}>
            <option value="">Choose a job</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Change status to</span>
          <select value={status} onChange={(e) => pick.onChoice({ jobId, status: OUTCOMES.find((s) => s === e.target.value) ?? '' })}>
            <option value="">Keep as it is</option>
            {OUTCOMES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <div className="decide-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => ignoring.ignore([email.id], 1)}>
            Ignore
          </button>
          <button type="button" className="btn" disabled={busy || !jobId} onClick={() => run(() => act.acceptEmail(email.id, jobId, status || null))}>
            {changes ? `Mark as ${STATUS_LABEL[status].toLowerCase()}` : 'Add to job'}
          </button>
        </div>
      </div>
      {failed && <p role="alert" className="problem">That didn’t save. Check your connection and try again.</p>}
    </article>
  );
}
