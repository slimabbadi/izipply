'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { launch } from '@shared/tasks';
import { Button } from '@/components/ui/button';
import type { DeskJob, DeskQuestion } from '@/lib/prolife/desk-contract';
import {
  canPushBack, countOf, evidenceGroups, fitLabel, fitTone, highlight, isBlocker, openQuestions, PUSHBACK, pushbackOn, questionOrder, ranked,
  readPosting, shownAnswer,
} from '@/lib/prolife/desk-view';
import styles from './desk.module.css';

export type DetailTab = 'vacancy' | 'evidence' | 'questions';
/** Saves one answer. Resolves to null when it was saved, otherwise to what went wrong. */
export type SaveAnswer = (question: DeskQuestion, value: string) => Promise<string | null>;
/** Answers typed but not saved, by question. They outlive a reload of the application. */
export interface Typed { get: (question: string) => string | undefined; set: (question: string, value: string | null) => void }

/** The ratings picked to push back on together, and the note that goes with them. */
export interface Pushing {
  picked: string[];
  note: string;
  busy: boolean;
  problem: string | null;
  onPick: (requirement: string) => void;
  onNote: (note: string) => void;
  onClear: () => void;
  onSend: () => void;
}

/** Text from the desk with literal wording marked. Always text nodes, never HTML. */
function Marked({ text, kind = 'posting' }: { text: string; kind?: 'posting' | 'evidence' }) {
  return highlight(text, kind).map((part, i) => part.mark ? <mark key={i} data-mark={part.mark}>{part.text}</mark> : part.text);
}

/** Beside a rating that isn't a match: the way to dispute it, and how the last dispute went. */
function PushBack({ job, row, pushing }: { job: DeskJob; row: DeskJob['requirements'][number]; pushing: Pushing }) {
  const last = pushbackOn(job, row);
  const outcome = last && PUSHBACK[last.result];
  return (
    <>
      {canPushBack(job, row) && (
        <Button
          size="sm"
          className={styles.push}
          aria-pressed={pushing.picked.includes(row.requirement)}
          aria-label={`Push back on: ${row.requirement}`}
          disabled={pushing.busy}
          onClick={() => pushing.onPick(row.requirement)}
        >
          Push back
        </Button>
      )}
      {last && <p className={styles.pushed}><strong data-tone={outcome!.tone}>{outcome!.label}</strong>{last.reply && `: ${last.reply}`}</p>}
    </>
  );
}

/** One bar for every picked rating. */
function PushTray({ pushing }: { pushing: Pushing }) {
  const { picked, note, busy, problem } = pushing;
  return (
    <form
      className={styles.tray}
      aria-label="Push back"
      onSubmit={(event) => {
        event.preventDefault();
        pushing.onSend();
      }}
    >
      <span role="status">{countOf(picked.length, 'point')} selected</span>
      <input
        type="text"
        value={note}
        maxLength={2000}
        aria-label="Why the rating is wrong"
        placeholder="Why? Optional"
        disabled={busy}
        onChange={(event) => pushing.onNote(event.target.value)}
      />
      <Button variant="quiet" disabled={busy} onClick={pushing.onClear}>Clear</Button>
      <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send pushback'}</Button>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

function Vacancy({ job, pushing, onEvidence }: { job: DeskJob; pushing: Pushing; onEvidence: () => void }) {
  const { blocks, meta, limits, moreLimits } = readPosting(job.posting);
  const open = ranked(job.requirements).filter((row) => isBlocker(row) || row.status !== 'MATCH');
  return (
    <>
      <aside className={styles.focus} aria-label="Focus summary">
        <h3>Constraints to check</h3>
        {limits.length
          ? <ul>{limits.map((line) => <li key={line}><Marked text={line} /></li>)}</ul>
          : <p>None picked out automatically. Read the posting.</p>}
        {moreLimits > 0 && <p className="hint">{moreLimits} more highlighted in the posting below.</p>}
        <h3>Open points in your fit</h3>
        {open.length ? (
          <>
            <ul className={styles.points}>
              {open.slice(0, 3).map((row, i) => (
                <li key={i}>
                  <span className={styles.tag} data-tone={fitTone(row)}>{isBlocker(row) ? 'Blocker' : fitLabel(row)}</span>
                  <span className={styles.point}><Marked text={row.requirement} /></span>
                  <PushBack job={job} row={row} pushing={pushing} />
                </li>
              ))}
            </ul>
            <Button size="sm" onClick={onEvidence}>{open.length > 3 ? `See all ${open.length} open points` : 'See evidence'}</Button>
          </>
        ) : <p>{job.requirements.length ? 'No gaps or partial ratings recorded.' : 'Not assessed yet.'}</p>}
      </aside>
      {!job.posting && <p className="hint">The full description comes with the assessment.</p>}
      {blocks.map(({ kind, lines }, i) =>
        kind === 'heading' ? <h3 key={i}>{lines[0]}</h3>
          : kind === 'subheading' ? <h4 key={i}>{lines[0]}</h4>
            : kind === 'list' ? <ul key={i}>{lines.map((line, n) => <li key={n}><Marked text={line} /></li>)}</ul>
              : <p key={i}><Marked text={lines[0]!} /></p>)}
      {meta.length > 0 && (
        <details className={styles.source}>
          <summary>Source and listing details</summary>
          {meta.map((line, i) => <p key={i}>{line}</p>)}
        </details>
      )}
    </>
  );
}

function Evidence({ job, pushing }: { job: DeskJob; pushing: Pushing }) {
  const groups = evidenceGroups(job.requirements);
  // Null follows each group: what is missing starts open. A button press opens or closes all of them.
  const [all, setAll] = useState<{ open: boolean; press: number } | null>(null);
  return (
    <>
      {job.requirements.length > 0 && (
        <div className={styles.counts}>
          {groups.map(({ name, tone, rows }) => (
            <span key={name} className={styles.tag} data-tone={rows.length ? tone : undefined}>{name} {rows.length}</span>
          ))}
          <Button size="sm" onClick={() => setAll((was) => ({ open: !was?.open, press: (was?.press ?? 0) + 1 }))}>
            {all?.open ? 'Collapse all' : 'Expand all'}
          </Button>
        </div>
      )}
      <p className={styles.muted}>{job.review || 'No review recorded yet.'}</p>
      {groups.filter(({ rows }) => rows.length).map(({ name, tone, rows }) => (
        <section key={name} className={styles.group}>
          <h3>{name} ({rows.length})</h3>
          {rows.map((row, i) => (
            <div key={`${i}:${all?.press ?? 0}`} className={styles.rating}>
              <details className={styles.requirement} data-tone={tone} open={all?.open ?? tone === 'bad'}>
                <summary>
                  <span><Marked text={row.requirement} /></span>
                  <small>{fitLabel(row)}{isBlocker(row) && ', blocker'}{row.category && ` (${row.category})`}</small>
                </summary>
                <p>{row.evidence ? row.status === 'MATCH' ? row.evidence : <Marked text={row.evidence} kind="evidence" /> : 'No evidence recorded.'}</p>
              </details>
              <PushBack job={job} row={row} pushing={pushing} />
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

function Question({ question, typed, save }: { question: DeskQuestion; typed: Typed; save: SaveAnswer }) {
  const { name, value, options, free, suggest, pay } = question;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const choices = options.length ? options : suggest ? [suggest] : [];
  const other = choices.includes(value) ? '' : value;
  const draft = typed.get(name);
  const text = draft ?? other;
  const send = async (next: string) => {
    if (!next.trim()) return;
    // Already saved: typing the same answer again leaves nothing to save.
    if (next.trim() === value) return typed.set(name, null);
    setBusy(next);
    setProblem(null);
    const failed = await save(question, next.trim());
    setBusy(null);
    setProblem(failed);
    if (!failed) typed.set(name, null);
  };
  const status = busy !== null ? 'Saving…' : draft !== undefined ? 'Not saved yet' : !value ? '' : question.filled ? 'Filled in for you' : 'Saved';
  const hint = choices.length ? pay ? 'Another amount, such as 95000' : 'Something else' : 'Your answer';
  return (
    <fieldset className={styles.question} data-question={name}>
      <legend>{name}</legend>
      {question.why && <p className={styles.muted}>{question.why}</p>}
      {question.past && suggest !== value && <p className="hint">You answered “{shownAnswer(question, suggest)}” for {question.past}.</p>}
      {/* Buttons, not radios: arrow keys would save each answer they pass, and the last one can send the application. */}
      {choices.length > 0 && (
        <div className={styles.choices}>
          {choices.map((option) => (
            <button key={option} type="button" aria-pressed={option === value} disabled={busy !== null} onClick={() => launch('saving an answer', () => send(option))}>
              {shownAnswer(question, option)}
              {option === suggest && <small> Suggested</small>}
            </button>
          ))}
        </div>
      )}
      {free && (
        <form
          className={styles.typed}
          onSubmit={(event) => {
            event.preventDefault();
            launch('saving an answer', () => send(text));
          }}
        >
          <textarea
            rows={1}
            value={text}
            placeholder={hint}
            aria-label={choices.length ? `Another answer to: ${name}` : name}
            inputMode={pay ? 'numeric' : undefined}
            disabled={busy !== null}
            onChange={(event) => typed.set(name, event.target.value === other ? null : event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
          {draft !== undefined && <Button type="submit" disabled={busy !== null || !text.trim()}>Save</Button>}
        </form>
      )}
      <p className={styles.saved} role="status" data-quiet={question.filled || draft !== undefined || undefined}>{status}</p>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </fieldset>
  );
}

function Questions({ job, typed, save }: { job: DeskJob; typed: Typed; save: SaveAnswer }) {
  const form = job.form!;
  // Set when the application is opened, so a question stays in its place while it is being answered.
  const [order] = useState(() => {
    const { open, done } = questionOrder(form.questions);
    return { open: open.map((question) => question.name), done: done.map((question) => question.name) };
  });
  const list = (names: string[]) => names.map((name) => form.questions.find((question) => question.name === name))
    .filter((question) => question !== undefined)
    .map((question) => <Question key={question.name} question={question} typed={typed} save={save} />);
  const left = openQuestions(job).length;
  const link = form.url && (
    <p><a href={form.url} target="_blank" rel="noopener noreferrer">Employer’s form <ExternalLink className="icon" size={14} aria-hidden /></a></p>
  );
  if (!form.answering) {
    return (
      <>
        {link}
        <dl className={styles.sent}>
          {form.questions.map((question) => (
            <div key={question.name}><dt>{question.name}</dt><dd>{shownAnswer(question) || 'Not answered'}</dd></div>
          ))}
        </dl>
      </>
    );
  }
  return (
    <>
      {link}
      <h3 role="status">{left ? `${countOf(left, 'question')} left` : 'All questions answered'}</h3>
      <p className={styles.muted}>
        {job.approved
          ? job.hold ? 'You approved this one for later. Nothing is sent until you submit it.' : 'You approved this one. Scout applies as soon as the last question is answered.'
          : 'Each answer saves when you pick it. Nothing is sent before you approve.'}
      </p>
      {form.missing && <p className={styles.alert} data-tone="warn">Not ready to submit. {form.missing}</p>}
      {list(order.open)}
      {order.done.length > 0 && (
        <>
          <h3 className={styles.answered}>Already answered ({order.done.length})</h3>
          <p className={styles.muted}>Change anything that looks wrong.</p>
          {list(order.done)}
        </>
      )}
    </>
  );
}

/** The vacancy, how it fits and the employer's questions, on one side of the review desk. */
export function DeskDetails({ job, tab, onTab, typed, save, pushing, size, onSize }: {
  job: DeskJob;
  tab: DetailTab;
  onTab: (tab: DetailTab) => void;
  typed: Typed;
  save: SaveAnswer;
  pushing: Pushing;
  /** Text size in percent. */
  size: number;
  onSize: (size: number) => void;
}) {
  const left = openQuestions(job).length;
  const tabs: { id: DetailTab; label: string }[] = [
    { id: 'vacancy', label: 'Vacancy' },
    { id: 'evidence', label: 'Fit and evidence' },
    ...(job.form ? [{ id: 'questions' as const, label: !job.form.answering ? 'Form' : left ? `Questions (${left})` : 'Questions, all answered' }] : []),
  ];
  const shown = tabs.some(({ id }) => id === tab) ? tab : 'vacancy';
  return (
    <>
      <div className={styles.bar}>
        <div className={styles.tabs} role="group" aria-label="Application details">
          {tabs.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={id === shown} onClick={() => onTab(id)}>{label}</button>
          ))}
        </div>
        <div className={styles.tools} role="group" aria-label="Text size">
          <Button variant="quiet" size="sm" aria-label="Smaller text" disabled={size <= 80} onClick={() => onSize(size - 10)}>A−</Button>
          <Button variant="quiet" size="sm" aria-label={`Text size ${size}%. Reset to 100%`} onClick={() => onSize(100)}>{size}%</Button>
          <Button variant="quiet" size="sm" aria-label="Larger text" disabled={size >= 180} onClick={() => onSize(size + 10)}>A+</Button>
        </div>
      </div>
      <div className={styles.scroll} key={`${job.id}:${shown}`}>
        <div className={styles.text}>
          {shown === 'vacancy' ? <Vacancy job={job} pushing={pushing} onEvidence={() => onTab('evidence')} />
            : shown === 'evidence' ? <Evidence job={job} pushing={pushing} />
              : <Questions key={job.version} job={job} typed={typed} save={save} />}
        </div>
      </div>
      {pushing.picked.length > 0 && <PushTray pushing={pushing} />}
    </>
  );
}
