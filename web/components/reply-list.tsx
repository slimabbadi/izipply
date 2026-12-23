'use client';

import { useId, useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { Status } from '@shared/types';
import { STATUS_LABEL, isSent } from '@shared/types';
import { HomeOpener, HomeRow, HomeSection, HomeWhen } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { InterviewInvite } from '@/components/interview-invite';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask, useIgnore } from '@/components/use-bulk';
import { useNewMail } from '@/components/whats-new';
import { Button } from '@/components/ui/button';
import type { AcceptedReply } from '@/lib/bulk';
import { bulkAcceptRepliesAction, bulkUndoAcceptedRepliesAction } from '@/lib/bulk-actions';
import type { EmailKind } from '@/lib/db/schema';
import { READS_AS } from '@/lib/email-kinds';
import { gmailMessageUrl } from '@/lib/gmail-link';
import type { InvitationView } from '@/lib/invitation-view';
import { NO_RESPONSE_LABEL } from '@/lib/no-response';
import { keySentence, replyState, withoutGreeting } from '@/lib/reply-view';
import type { ReplyState } from '@/lib/reply-view';
import styles from './reply-list.module.css';

export interface Reply {
  id: string;
  from: string;
  subject: string;
  excerpt: string;
  /** The words the reading rests on, when word matching found some. */
  phrase: string;
  kind: EmailKind;
  jobId: string | null;
  /** The model wasn't sure. */
  unsure: boolean;
  reason: string;
  /** What word matching found, when it disagrees with the model. */
  contradicts: { kind: EmailKind; phrase: string } | null;
  when: string;
  company: string;
  title: string;
  /** The stored excerpt stopped at the cap, so the rest is only in Gmail. */
  partial: boolean;
  /** The email carries a calendar invitation, whether or not it can still be added. */
  invited: boolean;
  /** Interview offers from real calendar data on this message, when its job is live. */
  invites?: InvitationView[];
}

export interface ReplyJob {
  id: string;
  company: string;
  title: string;
  status: Status;
  noResponse: boolean;
}

/** Where a reply goes when it is confirmed. A null status leaves the job's status alone. */
interface Choice {
  jobId: string;
  status: Status | null;
}

const OUTCOMES: Status[] = ['applied', 'interviewing', 'offer', 'rejected'];

/** From this many clear replies on, one button confirms them together. */
const TOGETHER = 4;

const nameOf = (job: { company: string; title: string }) => job.company || job.title;

/**
 * Replies to check. Each row says one thing: this job is here now, the email suggests it moves there.
 * Nothing changes until the owner confirms, and every confirmation can be undone.
 */
export function ReplyList({ emails, jobs, mailbox }: { emails: Reply[]; jobs: ReplyJob[]; mailbox: string }) {
  const expansion = useListExpansion();
  // Only what the owner picked. A reply without an entry still shows its own suggestion.
  const [picked, setPicked] = useState<Record<string, Partial<Choice>>>({});
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const { busy: accepting, saving, run, show } = useBulkTask();
  const ignoring = useIgnore('pending', (n) => plural(n, 'reply', 'replies'), () => undefined);
  const busy = accepting || ignoring.busy;
  // Only the row being saved waits; the owner can go on with the others.
  const isSaving = (id: string) => saving.has(id) || ignoring.saving.has(id);

  const rows = emails.slice(0, expansion.limit('replies')).map((email) => {
    const reading = replyState(email);
    const own = picked[email.id];
    const job = byId.get(own?.jobId ?? email.jobId ?? '');
    const status = own?.status !== undefined ? own.status : reading.state === 'split' ? undefined : reading.status;
    // A status the job already has is no change, and a receipt never suggests moving a job that is past Applied back.
    const receipt = own?.status === undefined && status === 'applied' && job && isSent(job.status);
    const next = status !== undefined && (receipt || status === job?.status) ? null : status;
    return { email, reading, job, next, decided: own?.status !== undefined };
  });
  // Confirming together takes only what is certain and shown whole: never a "probably" or a contradiction.
  const clear = rows.flatMap((row) => (
    row.reading.state === 'clear' && row.job && row.next !== undefined
      ? [{ emailId: row.email.id, jobId: row.job.id, status: row.next }] : []));

  const undo = (accepted: AcceptedReply[]) => run(async () => {
    const { restored } = await bulkUndoAcceptedRepliesAction(accepted);
    show(restored ? `${plural(restored, 'reply', 'replies')} back in Replies to check.` : 'Nothing moved back: the job changed since.');
  });

  const confirm = (items: { emailId: string; jobId: string; status: Status | null }[]) => {
    return run(async () => {
      const { accepted } = await bulkAcceptRepliesAction(items);
      const [first] = accepted;
      if (!first) return show('That reply was already handled, or the job changed since.');
      const job = byId.get(first.jobId);
      const said = accepted.length > 1 ? `${accepted.length} replies confirmed.`
        : first.moved && job ? `${nameOf(job)} is now ${STATUS_LABEL[first.moved.to]}.`
          : `Reply added to ${job ? nameOf(job) : 'the job'}.`;
      show(said, () => undo(accepted));
    }, items.map((item) => item.emailId));
  };

  const pick = (id: string, change: Partial<Choice>) => setPicked((now) => ({ ...now, [id]: { ...now[id], ...change } }));

  return (
    <HomeSection id="replies" title="Replies to check" count={emails.length} raised
      tool={clear.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" disabled={busy} onClick={() => confirm(clear)}>Confirm {clear.length} clear replies</Button>
      )}
    >
      <HomeRows id="replies-list">
        {rows.map(({ email, reading, job, next, decided }) => (
          <ReplyRow
            key={email.id}
            email={email}
            reading={reading}
            job={job}
            jobs={jobs}
            next={next}
            decided={decided}
            mailbox={mailbox}
            busy={isSaving(email.id)}
            onPick={(change) => pick(email.id, change)}
            onConfirm={() => job && next !== undefined && confirm([{ emailId: email.id, jobId: job.id, status: next }])}
            onIgnore={() => ignoring.ignore([email.id], 1)}
          />
        ))}
      </HomeRows>
      <ShowMore listId="replies-list" total={emails.length} expanded={expansion.isExpanded('replies')} onToggle={() => expansion.toggle('replies')} />
    </HomeSection>
  );
}

function ReplyRow({ email, reading, job, jobs, next, decided, mailbox, busy, onPick, onConfirm, onIgnore }: {
  email: Reply;
  reading: ReplyState;
  job: ReplyJob | undefined;
  jobs: ReplyJob[];
  /** The status it would move to, null for no change, undefined while the owner has to choose. */
  next: Status | null | undefined;
  /** The owner picked the status, so it is no longer a guess. */
  decided: boolean;
  mailbox: string;
  /** Being saved, so nothing on it can be pressed. */
  busy: boolean;
  onPick: (change: Partial<Choice>) => void;
  onConfirm: () => void;
  onIgnore: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { isNew, arrived } = useNewMail(email.id);
  const split = reading.state === 'split';
  const probably = reading.state === 'unsure' && !decided;
  const company = job ? job.company : email.company;
  const title = job ? job.title : email.title;
  const name = company || title || email.subject || 'No subject';
  // A sure reading needs only the sentence it rests on. Anything less shows how the email starts.
  const text = email.excerpt && (reading.state === 'clear' ? keySentence(email.excerpt, email.phrase) : withoutGreeting(email.excerpt));

  return (
    <HomeRow
      id={`reply-${email.id}`}
      name={name}
      sub={company ? title : email.from}
      href={job && `/jobs/${job.id}`}
      busy={busy}
      arrived={arrived}
      what={<>{!job ? (
        <label className={styles.job}>
          <span>Which job is this about?</span>
          <JobSelect jobs={jobs} value="" busy={busy} onChange={(jobId) => onPick({ jobId })} />
        </label>
      ) : (
        <div className={styles.move}>
          <span className={`${styles.now} s-${job.status}`}>{job.noResponse ? NO_RESPONSE_LABEL : STATUS_LABEL[job.status]}</span>
          <ArrowRight className={`icon ${styles.arrow}`} size={16} role="img" aria-label="changes to" />
          {split && next === undefined ? (
            <span className={styles.options} role="group" aria-label={`New status for ${name}`}>
              {reading.options.map((status) => {
                // Where the job already is, or a receipt for one already sent, is no change.
                const same = status === job.status || (status === 'applied' && isSent(job.status));
                return (
                  <button key={status} type="button" className={`${styles.option} s-${same ? job.status : status}`} disabled={busy} onClick={() => onPick({ status: same ? null : status })}>
                    {same ? 'No change' : STATUS_LABEL[status]}
                  </button>
                );
              })}
            </span>
          ) : (
            <span className={`status-select ${styles.next} ${next ? `s-${next}` : styles.same}`} data-probably={probably || undefined}>
              <select aria-label={`New status for ${name}`} value={next ?? ''} disabled={busy}
                onChange={(event) => onPick({ status: OUTCOMES.find((status) => status === event.target.value) ?? null })}>
                <option value="">No change</option>
                {OUTCOMES.filter((status) => status !== job.status).map((status) => (
                  <option key={status} value={status}>{STATUS_LABEL[status]}{probably && status === next ? ', probably' : ''}</option>
                ))}
              </select>
              <ChevronDown className="icon" size={16} aria-hidden />
            </span>
          )}
        </div>
      )}<HomeWhen isNew={isNew}>{email.when}</HomeWhen></>}
      note={(
        <>
          {split && <p className={styles.conflict}>{conflictText(email, reading.invite)}</p>}
          {open ? (
            <div id={panel} className={styles.email}>
              <p className={styles.subject}>{email.subject || 'No subject'}</p>
              <p className={styles.from}>{email.from}</p>
              <p className={styles.full}>{email.excerpt || 'No text was saved for this email.'}</p>
              {email.partial && <p className={styles.from}>This is the start of the email. The rest is in Gmail.</p>}
              <a href={gmailMessageUrl(email.id, mailbox)} target="_blank" rel="noopener noreferrer">Open in Gmail</a>
              {job && (
                <label className={styles.job}>
                  <span>Wrong job? Pick another</span>
                  <JobSelect jobs={jobs} value={job.id} busy={busy} onChange={(jobId) => onPick({ jobId })} />
                </label>
              )}
            </div>
          ) : text && <p className={styles.quote} data-more={reading.state !== 'clear' || undefined}>{text}</p>}
          {probably && email.reason && <p className={styles.reason}>Why “probably”: {email.reason}</p>}
          {email.invites?.map((invite) => <InterviewInvite key={invite.uid} invite={invite} inline />)}
        </>
      )}
      act={(
        <>
          <Button variant={job && next !== undefined && !probably ? 'primary' : 'default'} className="h-8 px-3 shadow-none" disabled={busy || !job || next === undefined}
            aria-label={`Confirm: ${confirmLabel(name, next)}`} onClick={onConfirm}>
            Confirm
          </Button>
          <Button variant="quiet" className="h-8" disabled={busy} aria-label={`Ignore reply from ${name}`} onClick={onIgnore}>Ignore</Button>
          <HomeOpener open={open} panel={panel} onToggle={() => setOpen(!open)} label={`${open ? 'Close' : 'Read'} email: ${email.subject || 'No subject'}`}>
            {open ? 'Close email' : 'Read email'}
          </HomeOpener>
        </>
      )}
    />
  );
}

function confirmLabel(name: string, next: Status | null | undefined): string {
  if (next === undefined) return `choose a status for ${name} first`;
  return next ? `${name} is ${STATUS_LABEL[next]}` : `add the reply to ${name}, no status change`;
}

/** Why nothing is picked, in one line: the two things that disagree. */
function conflictText({ kind, contradicts }: Reply, invite: boolean): string {
  if (invite) return `It reads like a ${kind === 'rejected' ? 'rejection' : 'receipt'}, but a calendar invite is attached. You choose.`;
  const reads = READS_AS[kind].toLowerCase();
  const phrase = contradicts?.phrase.replace(' * ', ' … ');
  return `It reads as “${reads}”, but ${phrase ? `“${phrase}”` : 'its wording'} suggests “${READS_AS[contradicts?.kind ?? kind].toLowerCase()}”. You choose.`;
}

function JobSelect({ jobs, value, busy, onChange }: { jobs: ReplyJob[]; value: string; busy: boolean; onChange: (jobId: string) => void }) {
  return (
    <select value={value} disabled={busy} onChange={(event) => onChange(event.target.value)}>
      {!value && <option value="">Choose a job</option>}
      {jobs.map((job) => <option key={job.id} value={job.id}>{[job.company, job.title].filter(Boolean).join(', ') || 'Unnamed job'}</option>)}
    </select>
  );
}
