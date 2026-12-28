'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatCalendarDay } from '@shared/calendar-day';
import type { Status } from '@shared/types';
import { STATUS_LABEL, isSent } from '@shared/types';
import { AnswerRow } from '@/components/answer-row';
import { ANSWER_LABEL, AnswerTrail } from '@/components/answer-trail';
import { useSettled } from '@/components/home-kept';
import { HomeSection, HomeWhen } from '@/components/home-list';
import homeStyles from '@/components/home-list.module.css';
import { InterviewInvite } from '@/components/interview-invite';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { useBulkTask } from '@/components/use-bulk';
import { useNewMail } from '@/components/whats-new';
import { Button } from '@/components/ui/button';
import { addInvitationAction } from '@/lib/actions';
import type { AcceptedReply } from '@/lib/bulk';
import { bulkAcceptRepliesAction, bulkIgnoreEmailsAction, bulkRestoreIgnoredAction, bulkUndoAcceptedRepliesAction } from '@/lib/bulk-actions';
import type { EmailKind } from '@/lib/db/schema';
import { READS_AS } from '@/lib/email-kinds';
import { gmailMessageUrl } from '@/lib/gmail-link';
import type { InvitationView } from '@/lib/invitation-view';
import { headline, keySentence, replyState, withoutGreeting } from '@/lib/reply-view';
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
  /** When it came: the moment, for the order; the day in the owner's time zone; and how long ago, mid-sentence. */
  at: number;
  day: string;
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
  /** The day it was sent, in the owner's time zone. */
  applied: string | null;
}

/** Where a reply goes when it is confirmed. A null status leaves the job's status alone. */
interface Choice {
  jobId: string;
  status: Status | null;
}

/** What the owner did with a reply. The row keeps showing it until they leave Home. */
interface Done {
  job: ReplyJob | undefined;
  /** The status it confirmed, null when the job kept its own, undefined when the email was ignored. */
  as: Status | null | undefined;
  saving: boolean;
  accepted?: AcceptedReply;
  /** The interview from its invite went into the calendar from here. */
  inCalendar?: boolean;
  problem?: string;
}

const OUTCOMES: Status[] = ['applied', 'interviewing', 'offer', 'rejected'];

/** The answer as a noun, so a button says what it confirms: Confirm interview, Confirm rejection. */
const NOUN: Record<Status, string> = {
  saved: 'saved', filled: 'filled', applied: 'application', interviewing: 'interview', offer: 'offer', rejected: 'rejection', withdrawn: 'withdrawal',
};

/** From this many clear replies on, one button confirms them together. */
const TOGETHER = 4;

const NOT_SAVED = 'Didn’t save, nothing changed. Try again.';

const newestFirst = (a: Reply, b: Reply) => b.at - a.at || (a.id < b.id ? -1 : 1);
const nameOf = (job: { company: string; title: string }) => job.company || job.title;
const openerId = (emailId: string) => `reply-open-${emailId}`;

interface Row {
  email: Reply;
  done: Done | null;
  reading: ReplyState;
  job: ReplyJob | undefined;
  /** The status it would move to, null for no change, undefined while the owner has to choose. */
  next: Status | null | undefined;
  /** The owner picked the status, so it is no longer a guess. */
  decided: boolean;
}

/**
 * Answers to confirm. Each row draws how long the answer took and what it seems to be. Nothing changes until the owner
 * confirms; then the row says so where it stands, with Undo, and only leaves once they come back to Home.
 */
export function ReplyList({ emails, jobs, mailbox }: { emails: Reply[]; jobs: ReplyJob[]; mailbox: string }) {
  const expansion = useListExpansion();
  // Only what the owner picked. A reply without an entry still shows its own suggestion.
  const [picked, setPicked] = useState<Record<string, Partial<Choice>>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [said, say] = useState('');
  const { run, show } = useBulkTask();
  const settled = useSettled<Reply, Done>('answers', emails, newestFirst);
  const byId = new Map(jobs.map((job) => [job.id, job]));

  const rows: Row[] = settled.list.slice(0, expansion.limit('replies')).map(({ row: email, state: done }) => {
    const reading = replyState(email);
    const own = picked[email.id];
    const job = byId.get(own?.jobId ?? email.jobId ?? '');
    const status = own?.status !== undefined ? own.status : reading.state === 'split' ? undefined : reading.status;
    // A status the job already has is no change, and a receipt never suggests moving a job that is past Applied back.
    const receipt = own?.status === undefined && status === 'applied' && job && isSent(job.status);
    const next = status !== undefined && (receipt || status === job?.status) ? null : status;
    return { email, done, reading, job, next, decided: own?.status !== undefined };
  });
  const waiting = settled.list.filter(({ state }) => !state).length;
  // Confirming together takes only what is certain and shown whole: never a "probably" or a contradiction.
  const clear = rows.filter((row) => !row.done && row.reading.state === 'clear' && row.job && row.next !== undefined);

  /** The pressed button goes away. The next row's email gets the keyboard, not its button, so a held Enter can't confirm it. */
  const moveOn = (handled: Row[]) => {
    const last = rows.indexOf(handled.at(-1)!);
    const next = [...rows.slice(last + 1), ...rows.slice(0, last)].find((row) => !row.done && !handled.includes(row));
    const target = document.getElementById(next ? openerId(next.email.id) : 'replies-h');
    if (!next && target) target.tabIndex = -1;
    target?.focus({ preventScroll: true });
  };
  /** The keyboard moved on when the button was pressed. A save that failed brings it back to that row's button. */
  const returnTo = useRef<{ id: string; from: Element | null } | null>(null);
  useEffect(() => {
    const back = returnTo.current;
    if (!back) return;
    // A reply with no job yet has Confirm disabled, so its own line takes the keyboard.
    const button = document.getElementById(`reply-${back.id}`)?.querySelector<HTMLButtonElement>('[data-act] button:not(:disabled)')
      ?? document.getElementById(openerId(back.id));
    if (!button) return;
    returnTo.current = null;
    if (document.activeElement === back.from || document.activeElement === document.body) button.focus({ preventScroll: true });
  });
  const fail = (ids: string[], problem: string) => {
    returnTo.current = { id: ids[0]!, from: document.activeElement };
    for (const id of ids) settled.drop(id);
    setFailed((now) => ({ ...now, ...Object.fromEntries(ids.map((id) => [id, problem])) }));
    say(problem);
  };
  const forget = (ids: string[]) => setFailed((now) => Object.fromEntries(Object.entries(now).filter(([id]) => !ids.includes(id))));

  const confirm = (handled: Row[], as?: Status | null) => {
    const items = handled.map((row) => ({ row, id: row.email.id, status: as === undefined ? row.next ?? null : as }));
    const ids = items.map((item) => item.id);
    forget(ids);
    for (const { row, status } of items) settled.settle(row.email, row.job!.id, { job: row.job, as: status, saving: true });
    moveOn(handled);
    if (items.length === 1) say(`${nameOf(handled[0]!.job!)}: ${doneLabel(items[0]!.status).toLowerCase()}`);
    return run(async () => {
      try {
        const { accepted } = await bulkAcceptRepliesAction(items.map(({ row, id, status }) => ({ emailId: id, jobId: row.job!.id, status })));
        const saved = new Map(accepted.map((reply) => [reply.emailId, reply]));
        for (const id of ids) {
          const reply = saved.get(id);
          if (reply) settled.update(id, { saving: false, accepted: reply });
          else settled.drop(id);
        }
        if (accepted.length < ids.length) show('Some of these were already handled, or the job changed since.', accepted.length ? () => undo(accepted) : undefined);
        else if (ids.length > 1) show(`${ids.length} answers confirmed.`, () => undo(accepted));
      } catch {
        fail(ids, NOT_SAVED);
      }
    }, ids);
  };

  const undo = (accepted: AcceptedReply[]) => {
    for (const { emailId } of accepted) settled.update(emailId, { saving: true, problem: undefined });
    return run(async () => {
      try {
        const { restored } = await bulkUndoAcceptedRepliesAction(accepted);
        for (const { emailId } of accepted) {
          if (!restored) settled.update(emailId, { saving: false, problem: 'Nothing moved back: the job changed since.' });
          // With several, the server may have left some alone, so its list decides which are open again.
          else if (accepted.length === 1) settled.reopen(emailId);
          else settled.drop(emailId);
        }
        if (restored) say(restored === 1 ? 'The answer is waiting for you again.' : `${restored} answers are waiting for you again.`);
      } catch {
        for (const { emailId } of accepted) settled.update(emailId, { saving: false, problem: 'Didn’t undo. Try again.' });
      }
    });
  };

  const ignore = (row: Row) => {
    const { id } = row.email;
    forget([id]);
    settled.settle(row.email, row.job?.id ?? '', { job: row.job, as: undefined, saving: true });
    moveOn([row]);
    say('Email ignored');
    return run(async () => {
      try {
        const { ignored } = await bulkIgnoreEmailsAction([id], 'pending');
        if (ignored.length) return settled.update(id, { saving: false });
        settled.drop(id);
        show('That reply was already handled.');
      } catch {
        fail([id], NOT_SAVED);
      }
    }, [id]);
  };
  const unignore = (id: string) => {
    settled.update(id, { saving: true, problem: undefined });
    return run(async () => {
      try {
        const { restored } = await bulkRestoreIgnoredAction([id], 'pending');
        if (!restored) return settled.update(id, { saving: false, problem: 'Nothing came back: the email was handled since.' });
        settled.reopen(id);
        say('The email is waiting for you again.');
      } catch {
        settled.update(id, { saving: false, problem: 'Didn’t undo. Try again.' });
      }
    });
  };

  const addToCalendar = (id: string, { uid, messageId, sequence }: InvitationView) => {
    settled.update(id, { saving: true, problem: undefined });
    return run(async () => {
      try {
        const result = await addInvitationAction({ uid, messageId, sequence });
        settled.update(id, result.ok ? { saving: false, inCalendar: true } : { saving: false, problem: result.message });
        if (result.ok) say('Interview added to your calendar.');
      } catch {
        settled.update(id, { saving: false, problem: 'Not added to your calendar. Try again.' });
      }
    });
  };

  if (!settled.list.length) return null;
  return (
    <HomeSection id="replies" title="Answers to confirm" count={waiting || undefined} raised
      tool={waiting === 0 ? <span className={styles.over}>All done. These rows clear on your next visit.</span> : clear.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" onClick={() => confirm(clear)}>Confirm {clear.length} clear answers</Button>
      )}
    >
      <p role="status" className="sr-only">{said}</p>
      <ul id="replies-list" className={homeStyles.rows}>
        {rows.map((row) => (
          <ReplyRow
            key={row.email.id}
            row={row}
            jobs={jobs}
            mailbox={mailbox}
            problem={row.done?.problem ?? failed[row.email.id]}
            onPick={(change) => setPicked((now) => ({ ...now, [row.email.id]: { ...now[row.email.id], ...change } }))}
            onConfirm={(as) => confirm([row], as)}
            onIgnore={() => ignore(row)}
            onUndo={() => (row.done?.accepted ? undo([row.done.accepted]) : unignore(row.email.id))}
            onCalendar={(invite) => addToCalendar(row.email.id, invite)}
          />
        ))}
      </ul>
      <ShowMore listId="replies-list" total={settled.list.length} expanded={expansion.isExpanded('replies')} onToggle={() => expansion.toggle('replies')} />
    </HomeSection>
  );
}

function ReplyRow({ row: { email, done, reading, job: current, next, decided }, jobs, mailbox, problem, onPick, onConfirm, onIgnore, onUndo, onCalendar }: {
  row: Row;
  jobs: ReplyJob[];
  mailbox: string;
  /** What went wrong with the last press on this row. */
  problem: string | undefined;
  onPick: (change: Partial<Choice>) => void;
  /** Without a status it confirms the one shown. */
  onConfirm: (as?: Status | null) => void;
  onIgnore: () => void;
  onUndo: () => void;
  onCalendar: (invite: InvitationView) => void;
}) {
  const [opened, setOpen] = useState(false);
  const panel = useId();
  const { isNew, arrived } = useNewMail(email.id);
  const open = opened && !done;
  // Undo leaves with the handled row, so the keyboard goes to the email it brought back.
  const wasDone = useRef(false);
  useEffect(() => {
    if (wasDone.current && !done && document.activeElement === document.body) document.getElementById(openerId(email.id))?.focus({ preventScroll: true });
    wasDone.current = !!done;
  }, [done, email.id]);
  /** Handling a reply closes its email, so Undo brings back the short row. */
  const handle = (act: () => void) => {
    setOpen(false);
    act();
  };
  const job = done ? done.job : current;
  const probably = !done && reading.state === 'unsure' && !decided;
  const choosing = !done && reading.state === 'split' && next === undefined;
  const company = job ? job.company : email.company;
  const title = job ? job.title : email.title;
  const name = company || title || email.subject || 'No subject';
  const outcome = done ? done.as ?? null : next;
  // A sure reading needs only the sentence it rests on. Anything less shows how the email starts.
  const text = email.excerpt && headline(reading.state === 'clear' ? keySentence(email.excerpt, email.phrase) : withoutGreeting(email.excerpt));
  const offer = email.invites?.find((invite) => invite.kind === 'add');
  const otherInvites = email.invites?.filter((invite) => invite.kind !== 'add') ?? [];
  const attending = done && done.as !== undefined && done.as !== 'rejected' && !done.saving;

  const trail = job ? (
    <AnswerTrail
      start={isSent(job.status) ? 'applied' : job.status}
      applied={job.applied}
      answered={email.day}
      outcome={choosing ? 'unclear' : outcome ?? null}
      label={choosing ? 'Which?' : outcome ? ANSWER_LABEL[outcome] : 'No change'}
      state={done ? (done.as === undefined ? 'ignored' : 'confirmed') : probably ? 'probably' : 'suggested'}
    />
  ) : (
    <label className={styles.job}>
      <span>Which job is this about?</span>
      <JobSelect jobs={jobs} value="" busy={!!done} onChange={(jobId) => onPick({ jobId })} />
    </label>
  );

  const act = done ? (
    <>
      {attending && offer && !done.inCalendar
        ? <Button className="h-8 px-3" aria-label={`Add to calendar, ${name}`} onClick={() => onCalendar(offer)}>Add to calendar</Button>
        : <span className={styles.over}>{done.as === undefined ? 'Ignored' : doneLabel(done.as)}</span>}
      {!done.saving && <Button variant="quiet" className="h-8" aria-label={`Undo, ${name}`} onClick={onUndo}>Undo</Button>}
    </>
  ) : choosing && job ? (
    <div className={styles.options} role="group" aria-label={`What did ${name} say?`}>
      {reading.options.map((status) => {
        // Where the job already is, or a receipt for one already sent, is no change.
        const same = status === job.status || (status === 'applied' && isSent(job.status));
        return <Button key={status} className="h-8 px-3" onClick={() => handle(() => onConfirm(same ? null : status))}>{same ? 'No change' : ANSWER_LABEL[status]}</Button>;
      })}
    </div>
  ) : (
    <Button variant={job && next !== undefined && !probably ? 'primary' : 'default'} className="h-8 px-3 shadow-none" disabled={!job || next === undefined}
      aria-label={`${confirmLabel(next)}, ${name}`} onClick={() => handle(onConfirm)}>
      {confirmLabel(next)}
    </Button>
  );

  return (
    <AnswerRow
      id={`reply-${email.id}`}
      name={name}
      sub={company ? title : email.from}
      href={job && `/jobs/${job.id}`}
      busy={done?.saving}
      arrived={arrived}
      trail={trail}
      act={act}
      wide={open ? (
        <div id={panel} className={styles.email}>
          <p className={styles.subject}>{email.subject || 'No subject'}</p>
          <p className={styles.from}>{email.from}</p>
          <p className={styles.full}>{email.excerpt || 'No text was saved for this email.'}</p>
          {email.partial && <p className={styles.from}>This is the start of the email. The rest is in Gmail.</p>}
          {probably && email.reason && <p className={styles.from}>Why “probably”: {email.reason}</p>}
          {email.invites?.map((invite) => <InterviewInvite key={invite.uid} invite={invite} inline />)}
          <div className={styles.tools}>
            {job && (
              <label className={styles.job}>
                <span>Status</span>
                <select aria-label={`New status for ${name}`} value={next === undefined ? 'choose' : next ?? ''}
                  onChange={(event) => onPick({ status: OUTCOMES.find((status) => status === event.target.value) ?? null })}>
                  {next === undefined && <option value="choose" disabled>Choose</option>}
                  <option value="">No change ({STATUS_LABEL[job.status]})</option>
                  {OUTCOMES.filter((status) => status !== job.status).map((status) => (
                    <option key={status} value={status}>{ANSWER_LABEL[status]}{probably && status === next ? ', probably' : ''}</option>
                  ))}
                </select>
              </label>
            )}
            {job && (
              <label className={styles.job}>
                <span>Wrong job? Pick another</span>
                <JobSelect jobs={jobs} value={job.id} busy={false} onChange={(jobId) => onPick({ jobId })} />
              </label>
            )}
            <span className={styles.links}>
              <Button asChild className="h-8 px-3"><a href={gmailMessageUrl(email.id, mailbox)} target="_blank" rel="noopener noreferrer">Open in Gmail</a></Button>
              <Button variant="quiet" className="h-8" aria-label={`Ignore email from ${name}`} onClick={() => handle(onIgnore)}>Ignore email</Button>
            </span>
          </div>
        </div>
      ) : attending && otherInvites.length > 0 && otherInvites.map((invite) => <InterviewInvite key={invite.uid} invite={invite} inline />)}
    >
      <button type="button" id={openerId(email.id)} className={styles.opener} disabled={!!done} aria-expanded={open} aria-controls={open ? panel : undefined}
        aria-label={`${open ? 'Close' : 'Read'} email: ${email.subject || 'No subject'}`} onClick={() => setOpen(!open)}>
        <span className={styles.lines}>
          <span className={reading.state === 'split' && !done ? styles.conflict : undefined}>
            {reading.state === 'split' && !done ? conflictText(email, reading.invite) : text || email.subject || 'No text was saved'}
          </span>
          <span className={problem ? styles.problem : undefined} role={problem ? 'alert' : undefined}>
            {problem ?? (done ? doneNote(done, offer) : (
              <>
                {isNew && <HomeWhen isNew>{' '}</HomeWhen>}
                {probably && next ? `Probably ${/^[aeio]/.test(NOUN[next]) ? 'an' : 'a'} ${NOUN[next]}. ` : ''}
                {offer ? `Invite for ${inviteWhen(offer)}` : `Email ${email.when}`}
              </>
            ))}
          </span>
        </span>
        {!done && <ChevronDown className="icon" size={16} aria-hidden />}
      </button>
    </AnswerRow>
  );
}

const inviteWhen = ({ day, time }: InvitationView) => `${formatCalendarDay(day, { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;

function confirmLabel(next: Status | null | undefined): string {
  if (next === undefined) return 'Confirm';
  return next ? `Confirm ${NOUN[next]}` : 'Add to job';
}

function doneLabel(as: Status | null | undefined): string {
  if (!as) return 'Added to job';
  return `${NOUN[as][0]!.toUpperCase()}${NOUN[as].slice(1)} confirmed`;
}

/** Where the job is now, and the invite's time while it can still be used. */
function doneNote({ as, inCalendar, job }: Done, offer: InvitationView | undefined): string {
  if (as === undefined) return 'Email ignored, job unchanged';
  if (offer && inCalendar) return `In your calendar: ${inviteWhen(offer)}`;
  const went = as === 'interviewing' ? 'Now in conversation' : as ? `Moved to ${STATUS_LABEL[as]}` : `Still ${job ? STATUS_LABEL[job.status] : 'where it was'}`;
  return offer && as !== 'rejected' ? `${went}, invite ${inviteWhen(offer)}` : went;
}

/** Why nothing is picked, in one line: the two things that disagree. */
function conflictText({ kind, contradicts }: Reply, invite: boolean): string {
  if (invite) return `Reads like a ${kind === 'rejected' ? 'rejection' : 'receipt'}, but has an invite`;
  const phrase = contradicts?.phrase.replace(' * ', ' … ');
  return `Reads as “${READS_AS[kind].toLowerCase()}”, but ${phrase ? `“${phrase}”` : 'its wording'} suggests “${READS_AS[contradicts?.kind ?? kind].toLowerCase()}”`;
}

function JobSelect({ jobs, value, busy, onChange }: { jobs: ReplyJob[]; value: string; busy: boolean; onChange: (jobId: string) => void }) {
  return (
    <select value={value} disabled={busy} onChange={(event) => onChange(event.target.value)}>
      {!value && <option value="">Choose a job</option>}
      {jobs.map((job) => <option key={job.id} value={job.id}>{[job.company, job.title].filter(Boolean).join(', ') || 'Unnamed job'}</option>)}
    </select>
  );
}
