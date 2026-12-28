'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { launch } from '@shared/tasks';
import { useNotice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { decideDeskAction, type DeskResult } from '@/lib/desk-actions';
import type { DeskDecision, DeskJob, DeskQuestion, DeskQueueJob } from '@/lib/prolife/desk-contract';
import { readJob, readQueue, troubleOf, type Trouble } from '@/lib/prolife/desk-read';
import {
  approvedIn, canPushBack, canRevise, canSkip, countOf, fitLabel, fitTone, FORWARD, gapLine, isApproval, nameOf, nextStep, nextUp, noteFacts, openQuestions, opensList, readyIn,
  stateLabel, stepOf, strip, toneOf, unfinishedIn, VIEW_LABEL, VIEW_TEXT, viewOf, VIEWS, visitsText, type DeskEvent, type DeskView,
} from '@/lib/prolife/desk-view';
import { DeskBatch } from './desk-batch';
import { AnswerBankDialog, BatchDialog, DecisionDialog, DecisionLogDialog, type BatchEvent, type BatchRow, type SendDecision } from './desk-dialogs';
import { DeskDetails, type DetailTab, type Pushing, type SaveAnswer, type Typed } from './desk-details';
import { DeskDocument } from './desk-document';
import { DeskDone } from './desk-done';
import styles from './desk.module.css';

const POLL = 20_000;
const SIZE_KEY = 'izipply:desk-text';
const SPLIT_KEY = 'izipply:desk-split';
const PAGES_KEY = 'izipply:desk-pages';
const SPLIT = 45;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Reading settings, kept by this browser. */
function useReading() {
  const [size, setSize] = useState(100);
  const [split, setSplit] = useState(SPLIT);
  const [dark, setDark] = useState(true);
  useEffect(() => {
    setSize(between(Math.round((Number(readStorage('local', SIZE_KEY)) || 100) / 10) * 10, 80, 180));
    setSplit(between(Number(readStorage('local', SPLIT_KEY)) || SPLIT, 25, 75));
    setDark(readStorage('local', PAGES_KEY) !== 'white');
  }, []);
  return {
    size, split, dark,
    setSize: (value: number) => {
      const next = between(value, 80, 180);
      setSize(next);
      writeStorage('local', SIZE_KEY, String(next));
    },
    setSplit: (value: number) => {
      const next = Math.round(between(value, 25, 75) * 10) / 10;
      setSplit(next);
      writeStorage('local', SPLIT_KEY, String(next));
    },
    setDark: (value: boolean) => {
      setDark(value);
      writeStorage('local', PAGES_KEY, value ? 'dark' : 'white');
    },
  };
}

function Divider({ split, onSplit }: { split: number; onSplit: (split: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (dragging && box?.width) onSplit(((event.clientX - box.left) / box.width) * 100);
  };
  return (
    <div
      className={styles.divider}
      role="separator"
      tabIndex={0}
      aria-label="Width of the details"
      aria-orientation="vertical"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={Math.round(split)}
      title="Drag to resize. Double-click to reset."
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (event.button) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={move}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => onSplit(SPLIT)}
      onKeyDown={(event) => {
        const to = { ArrowLeft: split - 2, ArrowRight: split + 2, Home: 25, End: 75 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        onSplit(to);
      }}
    />
  );
}

function Strip({ queue, open, onOpen }: { queue: DeskQueueJob[]; open: number | null; onOpen: (id: number) => void }) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    // Only the strip may move: scrollIntoView would also scroll the page.
    const current = bar.current?.querySelector<HTMLElement>('[aria-current]');
    if (!bar.current || !current) return;
    const [left, right] = [current.offsetLeft, current.offsetLeft + current.offsetWidth];
    if (left < bar.current.scrollLeft) bar.current.scrollLeft = left;
    else if (right > bar.current.scrollLeft + bar.current.clientWidth) bar.current.scrollLeft = right - bar.current.clientWidth;
  }, [open]);
  return (
    <nav ref={bar} className={styles.strip} aria-label="Applications">
      {strip(queue, open).map((job) => (
        <button
          key={job.id}
          type="button"
          className={styles.job}
          data-tone={toneOf(job.state)}
          title={job.title}
          aria-current={job.id === open || undefined}
          onClick={() => onOpen(job.id)}
        >
          <span>#{job.id} {nameOf(job.title).company || job.title}</span>
          <small>{stateLabel(job)}</small>
        </button>
      ))}
    </nav>
  );
}

function List({ id = 'desk-list-h', view, title, text, jobs, onOpen, children }: {
  id?: string;
  view: DeskView;
  title: string;
  text?: string;
  jobs: DeskQueueJob[];
  onOpen: (id: number) => void;
  /** Shown under the list. */
  children?: ReactNode;
}) {
  return (
    <section className={styles.listing} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className={styles.muted}>{text ?? (jobs.length ? VIEW_TEXT[view].some : VIEW_TEXT[view].none)}</p>
      {jobs.length > 0 && (
        <ul className="list">
          {jobs.map((job) => (
            <li key={job.id}>
              <button type="button" className={styles.row} onClick={() => onOpen(job.id)}>
                <span className={styles.rowName}>{job.title}</span>
                <span className={styles.muted}>{job.state === 'approved' ? job.location || 'Location not stated' : nextStep(job.state)}</span>
                <span className={styles.state} data-tone={toneOf(job.state)}>{stateLabel(job)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

function Facts({ job, onEvidence }: { job: DeskJob; onEvidence: () => void }) {
  const { language, languageFit, other } = noteFacts(job);
  const gaps = gapLine(job.requirements);
  const visits = job.visits && visitsText(job.visits);
  const tone = { GREENLIT: 'good', BORDERLINE: 'warn', 'NOT ADVISED': 'bad' }[job.verdict];
  const score = (value: number | null) => value !== null ? <span data-tone={tone}>{value}%</span>
    : job.verdict === 'REVIEW_REQUIRED' ? 'Second review due' : 'Not assessed';
  return (
    <>
      <dl className={styles.facts}>
        <div><dt>Location</dt><dd>{job.location || 'Not stated'}</dd></div>
        <div>
          <dt>Language</dt>
          <dd>{language || 'Not stated'}{languageFit && <> <span data-tone={fitTone(languageFit)}>{fitLabel(languageFit)}</span></>}</dd>
        </div>
        <div><dt>Hard fit</dt><dd>{score(job.hard)}</dd></div>
        <div><dt>Overall fit</dt><dd>{score(job.overall)}</dd></div>
        {other && <div><dt>Notes</dt><dd>{other}</dd></div>}
        {job.resumeVersion && <div><dt>Base résumé</dt><dd>{job.resumeVersion}</dd></div>}
        {visits && <div><dt>Portfolio visits</dt><dd>{visits.text}{visits.hint && <small className="hint"> {visits.hint}</small>}</dd></div>}
      </dl>
      {job.constraints.length > 0 && <p className={styles.alert} data-tone="bad">Blocker: {job.constraints.join('; ')}</p>}
      {gaps && (
        <p className={styles.alert} data-tone={gaps.tone}>
          {gaps.text} <Button variant="quiet" size="sm" onClick={onEvidence}>See evidence</Button>
        </p>
      )}
    </>
  );
}

type Open = { kind: 'decision'; event: DeskEvent; job: DeskJob; failed: number }
  | { kind: 'batch'; event: BatchEvent; rows: BatchRow[]; failed: number } | { kind: 'bank' } | { kind: 'log' };
const NO_PICKS = { points: [], note: '', busy: false, problem: null };
const typedKey = (job: number, name: string) => `${job}\n${name}`;

/**
 * The Scout review desk. Everything on it is read from the owner's computer through izipply's server and lives
 * only in this tab. A decision is sent once, from a click, for the version on screen.
 */
export function ReviewDesk() {
  const notice = useNotice();
  const reading = useReading();
  const [queue, setQueue] = useState<DeskQueueJob[] | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [view, setView] = useState<DeskView>('needs');
  const [open, setOpen] = useState<number | null>(null);
  const [job, setJob] = useState<DeskJob | null>(null);
  const [jobTrouble, setJobTrouble] = useState<Trouble | null>(null);
  const [tab, setTab] = useState<DetailTab>('vacancy');
  const [pane, setPane] = useState<'details' | 'document'>('details');
  const [dialog, setDialog] = useState<Open | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  /** The ratings picked to push back on, for the application on screen only. */
  const [picks, setPicks] = useState<{ points: string[]; note: string; busy: boolean; problem: string | null }>(NO_PICKS);
  const [refreshing, setRefreshing] = useState(false);
  /** The versions ticked in the list of ready applications. */
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  /** What the desk refused from the last batch, until the owner opens something. */
  const [refused, setRefused] = useState<{ id: number; title: string; error: string; submitting: boolean }[]>([]);
  /** The open application was chosen from the Needs you list, so a decision leads back there. */
  const fromList = useRef(false);
  /** The application on screen, for work that finishes after the owner has moved on. */
  const shown = useRef<number | null>(null);
  const turn = useRef(0);
  const jobTurn = useRef(0);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  /** How many answers could not be saved. A dialog remembers the number it opened with. */
  const failedSaves = useRef(0);
  const page = useRef<AbortController | null>(null);

  const loadQueue = useCallback(async (): Promise<DeskQueueJob[] | null> => {
    const mine = ++turn.current;
    const signal = page.current?.signal;
    try {
      const found = await readQueue(signal);
      if (mine === turn.current && !signal?.aborted) {
        setQueue(found);
        setTrouble(null);
      }
      return found;
    } catch (error) {
      // The last known queue stays, under a line saying it may be old. It is never shown as empty.
      if (mine === turn.current && !signal?.aborted) setTrouble(troubleOf(error));
      return null;
    }
  }, []);

  const loadJob = useCallback(async (id: number) => {
    const mine = ++jobTurn.current;
    const signal = page.current?.signal;
    setJobTrouble(null);
    try {
      const found = await readJob(id, signal);
      if (mine !== jobTurn.current || signal?.aborted) return;
      setJob(found);
      setView(viewOf(found.state));
    } catch (error) {
      if (mine === jobTurn.current && !signal?.aborted) setJobTrouble(troubleOf(error));
    }
  }, []);

  /**
   * Looks for Scout's replies. It takes over the ratings and nothing else, and only for the version on screen:
   * a changed application is announced, never swapped under the owner.
   */
  const loadPushbacks = useCallback(async (id: number) => {
    try {
      const found = await readJob(id, page.current?.signal);
      setJob((now) => now?.id !== id ? now : now.version !== found.version ? { ...now, pushbacks: found.pushbacks } : {
        ...now, pushbacks: found.pushbacks, requirements: found.requirements, verdict: found.verdict, hard: found.hard,
        overall: found.overall, constraints: found.constraints, review: found.review,
      });
      return found.pushbacks;
    } catch {
      // The queue request beside this one already says that the computer is away.
      return null;
    }
  }, []);

  const showList = useCallback((next: DeskView) => {
    shown.current = null;
    setPicks(NO_PICKS);
    setRefused([]);
    jobTurn.current++;
    setOpen(null);
    setJob(null);
    setView(next);
    window.history.replaceState(null, '', `#${next}`);
  }, []);

  const showJob = useCallback((next: DeskQueueJob) => {
    if (shown.current !== next.id) {
      setJob(null);
      setPicks(NO_PICKS);
      setRefused([]);
      setTab(next.state === 'questions' ? 'questions' : 'vacancy');
      setPane('details');
    }
    shown.current = next.id;
    setOpen(next.id);
    setView(viewOf(next.state));
    window.history.replaceState(null, '', `#${next.id}`);
    return loadJob(next.id);
  }, [loadJob]);

  const start = useCallback(async () => {
    const found = await loadQueue();
    if (!found || shown.current !== null) return;
    const hash = window.location.hash.slice(1);
    const named = found.find((one) => String(one.id) === hash);
    const next = named ?? (opensList(found) ? undefined : nextUp(found, null));
    if (hash === 'processing' || hash === 'done' || !next) showList(hash === 'processing' || hash === 'done' ? hash : 'needs');
    else await showJob(next);
  }, [loadQueue, showJob, showList]);

  useEffect(() => {
    const controller = new AbortController();
    page.current = controller;
    launch('opening the review desk', start);
    return () => controller.abort();
  }, [start]);

  const quiet = dialog !== null;
  const checking = job?.pushbacks.filter((one) => one.result === 'checking').length ? job.id : null;
  useEffect(() => {
    if (quiet) return;
    const look = () => {
      if (document.hidden) return;
      launch('refreshing the review desk', loadQueue);
      if (checking === null) return;
      launch('looking for Scout’s replies', async () => {
        const found = await loadPushbacks(checking);
        if (found && shown.current === checking && !found.some((one) => one.result === 'checking')) notice('Scout replied to your pushback.');
      });
    };
    const timer = setInterval(look, POLL);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [quiet, checking, loadQueue, loadPushbacks, notice]);

  const refresh = async () => {
    setRefreshing(true);
    await (shown.current === null && !queue ? start() : Promise.all([loadQueue(), shown.current === null ? null : loadJob(shown.current)]));
    setRefreshing(false);
  };

  const openView = async (next: DeskView) => {
    const mine = ++jobTurn.current;
    const found = await loadQueue() ?? queue;
    // The owner opened something else meanwhile, and that is what they want to see.
    if (mine !== jobTurn.current) return;
    fromList.current = false;
    // Several are ready, or approved ones wait to be submitted: that is one list. Otherwise the next one opens directly.
    const first = next === 'needs' && found && !opensList(found) ? nextUp(found, null) : undefined;
    if (first) await showJob(first);
    else showList(next);
  };

  const send = async (decision: DeskDecision): Promise<DeskResult> => {
    try {
      return await decideDeskAction(decision);
    } catch {
      // The request to izipply broke, so nobody can say whether the decision went through.
      return { ok: false, kind: 'unknown', message: 'izipply didn’t confirm this, so it may or may not have been saved. Check the application before you try again.' };
    }
  };

  /** After a decision: say what happened, and open the next application if this one left its view. */
  const advance = async (decided: DeskJob, message: string) => {
    const before = viewOf(decided.state);
    const found = await loadQueue();
    if (!found) return notice(message);
    const now = found.find((one) => one.id === decided.id);
    const after = now ? viewOf(now.state) : 'done';
    const { company } = nameOf(decided.title);
    // Approved for later just now: decided, though it stays under Needs you to be submitted.
    const parked = now?.state === 'approved' && decided.state !== 'approved';
    notice(after === before ? message : `${company || `#${decided.id}`} moved to ${VIEW_LABEL[after]}. ${message}`);
    if (shown.current !== decided.id) return;
    const next = before === 'needs' && !fromList.current ? nextUp(found, decided.id) : undefined;
    if (after === before && now && !parked) {
      if (now.state === 'questions') setTab('questions');
      await showJob(now);
    }
    else if (next) await showJob(next);
    else showList(before);
  };

  /** The desk may have saved it: show what it holds now instead of guessing, and never send it again. */
  const checkAgain = async (id: number, message: string) => {
    notice(message, undefined, { failed: true });
    await Promise.all([loadQueue(), shown.current === id ? loadJob(id) : null]);
  };

  const decide = (decided: DeskJob, failed: number): SendDecision => async (decision) => {
    await saving.current;
    // Approving now would send the application with the answer from before.
    if (isApproval(decision.event) && failedSaves.current !== failed) {
      return 'An answer you gave wasn’t saved, so nothing was sent. Close this and check the questions first.';
    }
    const result = await send(decision);
    if (!result.ok && result.kind !== 'unknown') return result.message;
    setDialog(null);
    setTyped(({ [typedKey(decided.id, `:${decision.event}`)]: _, ...rest }) => rest);
    if (result.ok) await advance(decided, result.message);
    else await checkAgain(decided.id, result.message);
    return null;
  };

  const decideBatch = (event: BatchEvent, rows: BatchRow[], failed: number): SendDecision => async (decision) => {
    await saving.current;
    if (failedSaves.current !== failed) return 'An answer you gave wasn’t saved, so nothing was sent. Close this and check the questions first.';
    const result = await send(decision);
    if (!result.ok && result.kind !== 'unknown') return result.message;
    setDialog(null);
    const submitting = event === 'submit-batch';
    // Whatever happened, the next approval starts from new ticks.
    if (!submitting) setTicks(new Set());
    const { approved = [], refused: left = [] } = (result.ok && result.batch) || {};
    setRefused(left.map(({ id, error }) => ({ id, error, submitting, title: rows.find((row) => row.id === id)?.title ?? `#${id}` })));
    notice(result.ok ? `${approved.length} ${submitting ? 'submitted' : 'approved'}. ${result.message}` : result.message, undefined, { failed: !result.ok });
    await loadQueue();
    return null;
  };

  const saveBank: SendDecision = async (decision) => {
    const result = await send(decision);
    if (!result.ok && result.kind !== 'unknown') return result.message;
    if (!result.ok) return 'Your computer didn’t confirm this, so it may or may not have been saved. Close this and open the answer bank again to check.';
    setDialog(null);
    notice(result.message);
    return null;
  };

  const saveAnswer = (asked: DeskJob): SaveAnswer => (question: DeskQuestion, answer) => {
    // One at a time, in the order they were given.
    const work = saving.current.then(async () => {
      const result = await send({ event: 'answer', id: asked.id, version: asked.version, question: question.name, answer });
      if (!result.ok) {
        failedSaves.current++;
        if (result.kind === 'unknown') await checkAgain(asked.id, result.message);
        // Said for the whole page too: the question may no longer be on screen when its save fails.
        else notice(`Your answer to “${question.name}” wasn’t saved. ${result.message}`, undefined, { failed: true });
        return result.message;
      }
      setJob((now) => now?.id !== asked.id || now.version !== asked.version || !now.form ? now : {
        ...now,
        form: { ...now.form, questions: now.form.questions.map((one) => one.name === question.name ? { ...one, value: answer, filled: false } : one) },
      });
      return result;
    });
    saving.current = work;
    return work.then(async (result) => {
      if (typeof result === 'string') return result;
      // Not awaited by the question: its answer is saved, and the application may be replaced by the next one.
      if (result.reload) await advance(asked, result.message);
      else {
        launch('refreshing the review desk', loadQueue);
        if (question.stop && question.stop === answer && shown.current === asked.id) {
          setTyped((was) => ({ ...was, [typedKey(asked.id, ':skip')]: `${question.name}: ${answer}` }));
          setDialog({ kind: 'decision', event: 'skip', job: asked, failed: failedSaves.current });
        }
      }
      return null;
    });
  };

  const sendPushback = async (asked: DeskJob, requirements: string[]) => {
    setPicks((was) => ({ ...was, busy: true, problem: null }));
    const result = await send({ event: 'pushback', id: asked.id, requirements, note: picks.note });
    const here = shown.current === asked.id;
    if (!result.ok && result.kind !== 'unknown') {
      if (here) setPicks((was) => ({ ...was, busy: false, problem: result.message }));
      return;
    }
    if (here) setPicks(NO_PICKS);
    if (!result.ok) return checkAgain(asked.id, result.message);
    notice(`Pushback: ${result.message}`);
    await loadPushbacks(asked.id);
  };
  const pushingFor = (of: DeskJob): Pushing => {
    // A point Scout is already checking, or no longer rates, drops out: the desk would refuse the whole bar for it.
    const picked = picks.points.filter((point) => of.requirements.some((row) => row.requirement === point && canPushBack(of, row)));
    return {
      picked, note: picks.note, busy: picks.busy, problem: picks.problem,
      onPick: (point) => setPicks((was) => ({
        ...was, problem: null, points: was.points.includes(point) ? was.points.filter((one) => one !== point) : [...was.points, point],
      })),
      onNote: (note) => setPicks((was) => ({ ...was, note })),
      onClear: () => setPicks(NO_PICKS),
      onSend: () => launch('sending a pushback', () => sendPushback(of, picked)),
    };
  };

  const reload = () => launch('refreshing the review desk', refresh);
  const go = (id: number) => {
    if (shown.current === null) fromList.current = view === 'needs';
    launch('opening an application', async () => {
      // The list of ready ones can hold an application that is newer than the queue.
      const find = (jobs: DeskQueueJob[] | null) => jobs?.find((one) => one.id === id);
      const next = find(queue) ?? find(await loadQueue());
      if (next) await showJob(next);
    });
  };

  const setText = (key: string, value: string | null) => setTyped(({ [key]: _, ...rest }) => value === null ? rest : { ...rest, [key]: value });
  const typedFor = (id: number): Typed => ({ get: (name) => typed[typedKey(id, name)], set: (name, value) => setText(typedKey(id, name), value) });
  const startBatch = (event: BatchEvent) => (rows: BatchRow[]) => {
    // Typed but not saved: approving now would send the application without it.
    const typing = rows.find((row) => Object.keys(typed).some((key) => key.startsWith(typedKey(row.id, '')) && !key.startsWith(typedKey(row.id, ':'))));
    if (typing) return notice(`Save or clear the answer you typed for ${typing.title} first.`, undefined, { failed: true });
    setDialog({ kind: 'batch', event, rows, failed: failedSaves.current });
  };
  const unsaved = (of: DeskJob) => (of.form?.answering ? of.form.questions : [])
    .filter((question) => typed[typedKey(of.id, question.name)] !== undefined).map((question) => question.name);

  if (!queue) {
    return (
      <>
        <div className="topbar wide"><h1 className="crumb">Scout</h1></div>
        <div className="content wide">
          {trouble ? (
            <section className="empty">
              <p role="alert">{trouble.text}</p>
              <p className="hint">Your applications are safe there. They show here again once it answers.</p>
              <Button variant="primary" disabled={refreshing} onClick={reload}>{refreshing ? 'Trying…' : 'Try again'}</Button>
            </section>
          ) : <p className="hint" role="status">Asking your computer…</p>}
        </div>
      </>
    );
  }

  const batch = open === null && view === 'needs' && readyIn(queue).length > 0;
  const approved = open === null && view === 'needs' ? approvedIn(queue) : [];
  const unfinished = unfinishedIn(queue).length;
  const sections = batch || approved.length > 0;
  const waiting = queue.filter((one) => viewOf(one.state) === view && !(batch && one.state === 'review') && !approved.includes(one));
  const listed = queue.find((one) => one.id === open);
  const stale = !!job && !jobTrouble && (!listed || listed.version !== job.version);
  const forward = job && FORWARD[job.state];
  const left = job ? openQuestions(job).length : 0;
  const choose = (event: DeskEvent) => job && setDialog({ kind: 'decision', event, job, failed: failedSaves.current });
  const name = nameOf(job?.title ?? listed?.title ?? '');

  return (
    <div className={styles.desk}>
      <div className="topbar wide">
        <h1 className="crumb">Scout</h1>
        <div className={`topbar-actions ${styles.top}`}>
          <div className="segmented" role="group" aria-label="Applications">
            {VIEWS.map((one) => (
              <button key={one} type="button" aria-pressed={view === one} onClick={() => launch('opening a view', () => openView(one))}>
                {VIEW_LABEL[one]} {queue.filter((entry) => viewOf(entry.state) === one).length}
              </button>
            ))}
          </div>
          <Button variant="quiet" onClick={() => setDialog({ kind: 'bank' })}>Answer bank</Button>
          <Button variant="quiet" onClick={() => setDialog({ kind: 'log' })}>Decisions</Button>
          <Button variant="quiet" aria-label="Refresh" disabled={refreshing} onClick={reload}><RefreshCw aria-hidden /></Button>
        </div>
      </div>
      {trouble && (
        <div className={styles.away}>
          <p role="alert">{trouble.text} What you see may be out of date.</p>
          <Button size="sm" disabled={refreshing} onClick={reload}>{refreshing ? 'Trying…' : 'Try again'}</Button>
        </div>
      )}
      {/* The Done list already names every application the strip would. */}
      {queue.length > 0 && !(open === null && view === 'done') && <Strip queue={queue} open={open} onOpen={go} />}
      {refused.length > 0 && (
        <div className={styles.away} role="alert">
          <div className={styles.refused}>
            <p>{refused[0]?.submitting ? 'Not submitted. Open' : 'Not approved. Check'} {refused.length === 1 ? 'it' : 'them'} and {refused[0]?.submitting ? 'check what changed' : 'tick again'}:</p>
            <ul>{refused.map((one) => <li key={one.id}>{one.title}: {one.error || 'refused by your computer'}</li>)}</ul>
          </div>
          <Button size="sm" onClick={() => setRefused([])}>Dismiss</Button>
        </div>
      )}
      {approved.length > 0 && (
        <List id="desk-approved-h" view={view} title="Approved, not submitted" text="Nothing is sent until you submit." jobs={approved} onOpen={go}>
          <div className={styles.submit}>
            {unfinished > 0 && (
              <p className={styles.muted}>
                {unfinished} more approved {unfinished === 1 ? 'one isn’t' : 'ones aren’t'} complete yet and won’t be sent now.
              </p>
            )}
            <Button variant={batch ? 'default' : 'primary'} disabled={!!trouble} onClick={() => startBatch('submit-batch')(approved)}>
              Submit approved ({approved.length})
            </Button>
          </div>
        </List>
      )}
      {batch && (
        <DeskBatch
          queue={queue}
          old={!!trouble}
          ticks={ticks}
          onTicks={setTicks}
          onOpen={go}
          onApprove={startBatch('approve-batch')}
          onLater={startBatch('approve-later-batch')}
        />
      )}
      {open === null && view === 'done' ? <DeskDone jobs={waiting} onOpen={go} /> : open === null ? (!sections || waiting.length > 0) && (
        <List view={view} title={sections ? 'Also waiting' : VIEW_LABEL[view]} jobs={waiting} onOpen={go} />
      ) : (
        <>
          <header className={styles.head}>
            <div className={styles.summary}>
              {name.company && <p className={styles.muted}>{name.company}</p>}
              <h2>{name.role}</h2>
              {job && <Facts job={job} onEvidence={() => { setTab('evidence'); setPane('details'); }} />}
            </div>
            {job && (
              <div className={styles.decide}>
                <div className={styles.actions}>
                  {canSkip(job.state) && <Button onClick={() => choose('skip')}>Skip</Button>}
                  {canRevise(job.state) && <Button onClick={() => choose('revise')}>Request changes</Button>}
                  {left > 0 && (
                    <Button variant={forward ? 'default' : 'primary'} onClick={() => { setTab('questions'); setPane('details'); }}>
                      Answer {countOf(left, 'question')}
                    </Button>
                  )}
                  {job.state === 'review' && <Button onClick={() => choose('approve-later')}>Approve, submit later</Button>}
                  {forward && <Button variant="primary" onClick={() => choose(forward.event)}>{forward.label}</Button>}
                </div>
                <p className={styles.step}>
                  <span className={styles.state} data-tone={toneOf(job.state)}>{stateLabel({ state: job.state, open: left })}</span>
                  <span>{stepOf(job)}</span>
                </p>
                {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer">Original posting</a>}
              </div>
            )}
          </header>
          {stale && (
            <div className={styles.away}>
              <p role="status">This application changed on your computer.</p>
              <Button size="sm" onClick={reload}>Show the latest</Button>
            </div>
          )}
          {jobTrouble && (
            <div className={styles.away}>
              <p role="alert">This application couldn’t be loaded. {jobTrouble.text}</p>
              <Button size="sm" disabled={refreshing} onClick={reload}>Try again</Button>
            </div>
          )}
          {!job && !jobTrouble && <p className={`hint ${styles.loading}`} role="status">Loading the application…</p>}
          {job && (
            <>
              <div className={`segmented ${styles.panes}`} role="group" aria-label="Show">
                <button type="button" aria-pressed={pane === 'details'} onClick={() => setPane('details')}>Details</button>
                <button type="button" aria-pressed={pane === 'document'} onClick={() => setPane('document')}>Résumé</button>
              </div>
              <div
                className={styles.split}
                data-pane={pane}
                style={{ '--split': `${reading.split}%`, '--zoom': reading.size / 100 } as CSSProperties}
              >
                <section className={styles.details} aria-label="Details">
                  <DeskDetails
                    job={job}
                    tab={tab}
                    onTab={setTab}
                    typed={typedFor(job.id)}
                    save={saveAnswer(job)}
                    pushing={pushingFor(job)}
                    size={reading.size}
                    onSize={reading.setSize}
                  />
                </section>
                <Divider split={reading.split} onSplit={reading.setSplit} />
                <section className={styles.document} aria-label="Résumé">
                  <DeskDocument key={job.id} job={job} dark={reading.dark} onDark={reading.setDark} />
                </section>
              </div>
            </>
          )}
        </>
      )}
      {dialog?.kind === 'decision' && (
        <DecisionDialog
          key={`${dialog.job.id}:${dialog.event}`}
          event={dialog.event}
          job={dialog.job}
          unsaved={unsaved(dialog.job)}
          words={typed[typedKey(dialog.job.id, `:${dialog.event}`)] ?? ''}
          onWords={(words) => setText(typedKey(dialog.job.id, `:${dialog.event}`), words)}
          send={decide(dialog.job, dialog.failed)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'batch' && (
        <BatchDialog
          event={dialog.event}
          rows={dialog.rows}
          send={decideBatch(dialog.event, dialog.rows, dialog.failed)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'bank' && <AnswerBankDialog send={saveBank} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'log' && <DecisionLogDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
