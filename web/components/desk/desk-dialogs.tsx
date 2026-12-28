'use client';

import { useEffect, useState } from 'react';
import { launch } from '@shared/tasks';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { DeskDecision, DeskJob, DeskLogEntry, DeskMemory } from '@/lib/prolife/desk-contract';
import { readLog, readMemory, troubleOf } from '@/lib/prolife/desk-read';
import { countOf, isApproval, openQuestions, PUSHBACK, REASONS, salaryOf, type DeskEvent } from '@/lib/prolife/desk-view';
import styles from './desk.module.css';

/** Sends a decision. Resolves to null when it is settled, otherwise to what to fix in the open dialog. */
export type SendDecision = (decision: DeskDecision) => Promise<string | null>;

const TITLE: Record<DeskEvent, string> = {
  start: 'Start the review', allow: 'Allow borderline tailoring', approve: 'Approve and apply', 'approve-later': 'Approve, submit later', skip: 'Skip this application', revise: 'Request changes',
};
const CONFIRM: Record<DeskEvent, string> = {
  start: 'Start', allow: 'Allow tailoring', approve: 'Approve and apply', 'approve-later': 'Approve', skip: 'Skip', revise: 'Send feedback',
};

function explain(event: DeskEvent, job: DeskJob): string {
  if (event === 'skip') return 'This takes the application out of the queue.';
  if (event === 'revise') return 'What should change?';
  if (event === 'approve-later') return 'Nothing is sent now. It waits under Needs you until you choose Submit approved.';
  if (event !== 'approve') return 'This starts the work. Nothing is sent to the employer.';
  const { form } = job;
  const files = ['the clean résumé', ...(form?.attachments ?? [])].join(', ');
  const to = form?.url ? new URL(form.url).hostname : 'the employer';
  const open = openQuestions(job).length;
  const when = !form ? 'once the form is checked and complete' : open ? `as soon as you answer the last ${countOf(open, 'question')}` : 'right after this';
  return `Scout sends ${files} to ${to} ${when}.`;
}

/**
 * Confirms one decision about the version on screen. `words` is what the owner typed: the page keeps it, so a
 * refused or closed dialog loses nothing.
 */
export function DecisionDialog({ event, job, unsaved, words, onWords, send, onClose }: {
  event: DeskEvent;
  job: DeskJob;
  /** Questions with an answer typed but not saved. Approving now would leave them out. */
  unsaved: string[];
  words: string;
  onWords: (words: string) => void;
  send: SendDecision;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reasons = REASONS[event];
  const blocked = isApproval(event) && unsaved.length > 0;
  const submit = async () => {
    const reason = [...picked, words.trim()].filter(Boolean).join('; ');
    if (event === 'revise' && !reason) return setProblem('Pick or describe what should change.');
    setBusy(true);
    setProblem(null);
    const failed = await send({ event, id: job.id, version: job.version, reason });
    setBusy(false);
    setProblem(failed);
  };
  return (
    <Dialog
      open
      titleId="desk-decision-h"
      title={TITLE[event]}
      hint={job.title}
      busy={busy}
      onClose={onClose}
      foot={(
        <span>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="desk-decision" disabled={busy || blocked}>{busy ? 'Sending…' : CONFIRM[event]}</Button>
        </span>
      )}
    >
      <form
        id="desk-decision"
        className={styles.form}
        onSubmit={(submitted) => {
          submitted.preventDefault();
          launch('sending a decision', submit);
        }}
      >
        <p>{explain(event, job)}</p>
        {event === 'approve' && <p className="hint">This covers the consent needed to process the application, but no optional consents.</p>}
        {blocked && <p className="problem" role="alert">Save or clear the answer you typed for “{unsaved[0]}” first.</p>}
        {reasons && (
          <>
            {event !== 'revise' && <p className="hint">Why? Optional, but it helps Scout learn what you like.</p>}
            <div className={styles.choices} role="group" aria-label="Reasons">
              {reasons.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={picked.includes(reason)}
                  onClick={() => setPicked((was) => was.includes(reason) ? was.filter((one) => one !== reason) : [...was, reason])}
                >
                  {reason}
                </button>
              ))}
            </div>
            <textarea
              rows={event === 'revise' ? 4 : 2}
              maxLength={4000}
              value={words}
              aria-label={event === 'revise' ? 'Details' : 'Another reason'}
              placeholder={event === 'revise' ? 'Details' : 'Something else'}
              onChange={(changed) => onWords(changed.target.value)}
            />
          </>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
      </form>
    </Dialog>
  );
}

export type BatchEvent = 'approve-batch' | 'approve-later-batch' | 'submit-batch';
export interface BatchRow { id: number; version: number; title: string; salary: { value: string } | null; warnings?: string[] }
const BATCH: Record<BatchEvent, { ask: string; confirm: string; what: string }> = {
  'approve-batch': { ask: 'Apply to', confirm: 'Approve and apply', what: 'Scout sends each one once, as soon as its form is complete. This can’t be undone.' },
  'approve-later-batch': { ask: 'Approve', confirm: 'Approve', what: 'Nothing is sent now. They wait under Needs you until you choose Submit approved.' },
  'submit-batch': { ask: 'Submit', confirm: 'Submit approved', what: 'Scout sends each one once. This can’t be undone.' },
};

/** Confirms one decision about several applications, naming each one with its salary. */
export function BatchDialog({ event, rows, send, onClose }: { event: BatchEvent; rows: BatchRow[]; send: SendDecision; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const failed = await send({ event, jobs: rows.map(({ id, version }) => ({ id, version })) });
    setBusy(false);
    setProblem(failed);
  };
  return (
    <Dialog
      open
      titleId="desk-approve-h"
      title={`${BATCH[event].ask} ${rows.length === 1 ? 'this job' : `these ${rows.length} jobs`}?`}
      busy={busy}
      onClose={onClose}
      foot={(
        <span>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => launch('deciding on several applications', submit)}>
            {busy ? 'Sending…' : BATCH[event].confirm}
          </Button>
        </span>
      )}
    >
      <div className={styles.form}>
        <ul className={styles.log}>
          {rows.map((row) => (
            <li key={row.id}>
              <strong>{row.title}</strong>
              <span>Salary: {salaryOf(row)}</span>
              {!!row.warnings?.length && <span className={styles.caution} data-tone="warn">{row.warnings.join('. ')}</span>}
            </li>
          ))}
        </ul>
        <p>{BATCH[event].what}</p>
        <p className="hint">This covers the consent needed to process each application, but no optional consents.</p>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}

/** Loads what a dialog shows when it opens. */
function useLoaded<T>(read: (signal: AbortSignal) => Promise<T>): { value: T | null; problem: string | null } {
  const [value, setValue] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    read(stop.signal).then(setValue).catch((error: unknown) => {
      if (!stop.signal.aborted) setProblem(troubleOf(error).text);
    });
    return () => stop.abort();
  }, [read]);
  return { value, problem };
}

interface Entry { key: number; question: string; answer: string }
const amount = (text: string) => /^\d{1,9}$/.test(text.trim()) ? Number(text) : null;

function BankForm({ memory, send, onBusy }: { memory: DeskMemory; send: SendDecision; onBusy: (busy: boolean) => void }) {
  const [floor, setFloor] = useState(memory.floor?.toString() ?? '');
  const [target, setTarget] = useState(memory.target?.toString() ?? '');
  const [entries, setEntries] = useState<Entry[]>(() => memory.answers.map(([question, answer], key) => ({ key, question, answer })));
  const [next, setNext] = useState(entries.length);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (key: number, part: Partial<Entry>) => setEntries((was) => was.map((entry) => entry.key === key ? { ...entry, ...part } : entry));
  const submit = async () => {
    const [low, high] = [amount(floor), amount(target)];
    const empty = !floor.trim() && !target.trim();
    if (!empty && (!low || !high || low > high)) return setProblem('Enter both salaries in whole euros, with the minimum no higher than the target. Or leave both empty.');
    const answers = entries.map(({ question, answer }): [string, string] => [question.trim(), answer.trim()]);
    if (answers.some(([question, answer]) => !question || !answer)) return setProblem('Fill in each question and answer, or remove the row.');
    if (new Set(answers.map(([question]) => question)).size < answers.length) return setProblem('Two rows have the same question. Keep one.');
    onBusy(true);
    setProblem(null);
    const failed = await send({ event: 'settings', digest: memory.digest, floor: low, target: high, answers });
    onBusy(false);
    setProblem(failed);
  };
  return (
    // eslint-disable-next-line jobfill/form-has-submit -- the dialog's foot holds it, tied by form="desk-bank"
    <form
      id="desk-bank"
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        launch('sending a decision', submit);
      }}
    >
      <p className="hint">Gross per year in euros. Scout asks up to the employer’s ceiling. Without a range, you pick an amount yourself.</p>
      <div className={styles.pair}>
        <label className="field"><span>Minimum</span><input type="text" inputMode="numeric" value={floor} onChange={(event) => setFloor(event.target.value)} /></label>
        <label className="field"><span>Target</span><input type="text" inputMode="numeric" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      </div>
      <h3>Reusable answers</h3>
      <p className="hint">Save stable facts only. Changes apply to future forms, not to applications you already have.</p>
      {entries.map(({ key, question, answer }, i) => (
        <div key={key} className={styles.entry} role="group" aria-label={`Reusable answer ${i + 1}`}>
          <label className="field"><span>Question</span><input type="text" value={question} onChange={(event) => change(key, { question: event.target.value })} /></label>
          <label className="field"><span>Answer</span><input type="text" value={answer} onChange={(event) => change(key, { answer: event.target.value })} /></label>
          <Button variant="quiet" aria-label={`Remove ${question || `answer ${i + 1}`}`} onClick={() => setEntries((was) => was.filter((entry) => entry.key !== key))}>Remove</Button>
        </div>
      ))}
      <div>
        <Button
          onClick={() => {
            setEntries((was) => [...was, { key: next, question: '', answer: '' }]);
            setNext(next + 1);
          }}
        >
          Add answer
        </Button>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

/** The salary range and stable answers Scout reuses. Read again each time it opens. Saving replaces all of it, so it names the bank it read. */
export function AnswerBankDialog({ send, onClose }: { send: SendDecision; onClose: () => void }) {
  const { value, problem } = useLoaded(readMemory);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      titleId="desk-bank-h"
      title="Answer bank"
      busy={busy}
      onClose={onClose}
      foot={(
        <span>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="desk-bank" disabled={busy || !value}>{busy ? 'Saving…' : 'Save preferences'}</Button>
        </span>
      )}
    >
      {value ? <BankForm memory={value} send={send} onBusy={setBusy} />
        : problem ? <p className="problem" role="alert">{problem}</p> : <p className="hint" role="status">Loading…</p>}
    </Dialog>
  );
}

const DID: Record<string, string> = {
  approve: 'Approved', 'approve-later': 'Approved for later', submit: 'Submitted', skip: 'Skipped', revise: 'Asked for changes', authorize: 'Authorized submission', allow: 'Allowed tailoring', start: 'Started the review',
};
const LOG_SHOWN = 200;
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/** The desk writes "2026-12-28 09:30:00" in UTC. */
function when(at: string): string {
  const time = new Date(`${at.replace(' ', 'T')}Z`);
  return Number.isNaN(time.getTime()) ? '' : moment.format(time);
}

function headline({ kind, subject, choice }: DeskLogEntry): string {
  if (kind === 'decision') return DID[subject] ?? subject;
  if (kind === 'pushback') return `Pushed back on: ${subject}`;
  if (kind === 'pushback reply') {
    const outcome = Object.entries(PUSHBACK).find(([result]) => result === choice)?.[1].label.toLowerCase();
    return `Scout’s reply${outcome ? `, ${outcome}` : ''}: ${subject}`;
  }
  return `${subject}: ${choice || 'cleared'}`;
}

function LogRow({ entry }: { entry: DeskLogEntry }) {
  return (
    <li>
      <strong>{headline(entry)}</strong>
      {entry.reason && <span>{entry.reason}</span>}
      <small className="hint">{[entry.title, when(entry.at)].filter(Boolean).join(', ')}</small>
    </li>
  );
}

/** Everything the owner decided on the desk, newest first. */
export function DecisionLogDialog({ onClose }: { onClose: () => void }) {
  const { value, problem } = useLoaded(readLog);
  return (
    <Dialog
      open
      titleId="desk-log-h"
      title="Your decisions"
      hint="Kept on your computer, not in izipply. Scout reads them to make better suggestions. They never approve anything for you."
      onClose={onClose}
      foot={<span><Button onClick={onClose}>Close</Button></span>}
    >
      {problem ? <p className="problem" role="alert">{problem}</p>
        : !value ? <p className="hint" role="status">Loading…</p>
          : !value.length ? <p>Nothing yet. Your next approval, skip or answer appears here.</p> : (
            <>
              <ul className={styles.log}>{value.slice(0, LOG_SHOWN).map((entry) => <LogRow key={entry.id} entry={entry} />)}</ul>
              {value.length > LOG_SHOWN && <p className="hint">Showing the latest {LOG_SHOWN} of {value.length}.</p>}
            </>
          )}
    </Dialog>
  );
}

