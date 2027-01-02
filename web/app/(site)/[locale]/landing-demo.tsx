'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowLeftRight, ArrowRight, Calendar, ChartColumn, ChevronDown, ChevronUp, Circle, Inbox, Pause, Play, Send, Settings, SquareArrowOutUpRight, SquareKanban, X } from 'lucide-react';
import { Lockup } from '@shared-ui/brand';
import { DEMO_URL } from '@/lib/site';
import type { LandingCopy, SampleStatus } from './landing-copy';
import { Glide, prefersReducedMotion, TabLine, Travel, useFadeOnChange } from './motion';

/** The real app's sidebar icons (web/components/nav.tsx), in the preview's nav order: Home, Jobs, Calendar, Analytics, Settings. */
const PREVIEW_NAV_ICONS = [Inbox, SquareKanban, Calendar, ChartColumn, Settings];

/** What the visitor did with a sample reply. Nothing here leaves the page. */
export type ReplyState = 'pending' | 'marked' | 'ignored';

/** How long each dashboard view stays before the tour moves on. */
export const TOUR_STEP_MS = 7000;
/** The board tab, where Open in izipply lands. */
const BOARD_TAB = 2;

interface Demo {
  copy: LandingCopy;
  replies: [ReplyState, ReplyState];
  setReply: (index: number, state: ReplyState) => void;
  reset: () => void;
  tab: number;
  /** Shows a view and stops the tour: the visitor has taken over. */
  choose: (tab: number) => void;
  /** Shows a view without stopping the tour. */
  advance: () => void;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  /** Asks the board to focus the job Open in izipply points at. */
  focusJob: number;
  openJob: () => void;
}

const DemoContext = createContext<Demo | null>(null);

function useDemo(): Demo {
  const demo = useContext(DemoContext);
  if (!demo) throw new Error('Landing demo widgets must sit inside <LandingDemo>.');
  return demo;
}

/**
 * The sample data shared by the hero picture, the dashboard tour and the side panel example:
 * confirming a reply in the tour updates the hero's counts and moves the job on the board.
 */
export function LandingDemo({ copy, children }: { copy: LandingCopy; children: ReactNode }) {
  const [replies, setReplies] = useState<[ReplyState, ReplyState]>(['pending', 'pending']);
  const [tab, setTab] = useState(0);
  const [paused, setPaused] = useState(false);
  const [focusJob, setFocusJob] = useState(0);

  // Without motion the tour never turns on its own; the visitor picks each view. Nor does it in one column,
  // where the views differ by hundreds of pixels and a turn would move the page under the reader.
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches || window.matchMedia('(max-width: 900px)').matches) setPaused(true);
    const stop = () => setPaused(true);
    motion.addEventListener('change', stop);
    return () => motion.removeEventListener('change', stop);
  }, []);

  const demo = useMemo<Demo>(() => ({
    copy,
    replies,
    setReply: (index, state) => setReplies((current) => {
      const next: [ReplyState, ReplyState] = [...current];
      next[index] = state;
      return next;
    }),
    reset: () => setReplies(['pending', 'pending']),
    tab,
    choose: (next) => { setPaused(true); setTab(next); },
    advance: () => setTab((current) => (current + 1) % 4),
    paused,
    setPaused,
    focusJob,
    openJob: () => { setPaused(true); setTab(BOARD_TAB); setFocusJob((n) => n + 1); },
  }), [copy, replies, tab, paused, focusJob]);

  return <DemoContext.Provider value={demo}>{children}</DemoContext.Provider>;
}

function Chip({ status, label }: { status: SampleStatus; label: string }) {
  return <span className={`status s-${status}`}>{label}</span>;
}

/** The tilted dashboard in the hero. It mirrors the tour's sample replies and links to the live demo. */
export function HeroPreview() {
  const { copy, replies } = useDemo();
  const rows = copy.tour.rows;
  const left = replies.filter((state) => state === 'pending').length;
  const marked = replies.filter((state) => state === 'marked').length;
  const stats = [8 - marked, 3 + Number(replies[0] === 'marked'), 1, 5];

  return (
    <div className="ln-preview">
      <div className="ln-preview-window">
        <div className="ln-preview-bar" aria-hidden="true"><i /><i /><i /><span>demo.izipply.com</span></div>
        <div className="ln-preview-app" aria-hidden="true" inert>
          <div className="ln-preview-side">
            <Lockup className="ln-preview-lockup" />
            {copy.preview.nav.map((item, i) => {
              const NavIcon = PREVIEW_NAV_ICONS[i]!;
              return <span key={item} className={i === 0 ? 'ln-preview-nav is-current' : 'ln-preview-nav'}><NavIcon className="icon" size={16} aria-hidden="true" />{item}</span>;
            })}
            <div className="ln-preview-links">
              {copy.preview.extension}
              <span><i className="ln-dot" aria-hidden="true" /> {copy.preview.connected}</span>
              {copy.preview.gmail}
              <span><i className="ln-dot" aria-hidden="true" /> {copy.preview.connected}</span>
            </div>
          </div>
          <div className="ln-preview-main">
            <div className="ln-preview-head"><b>{copy.preview.title}</b><span>{copy.preview.date}</span></div>
            <div className="ln-preview-stats">
              {copy.preview.stats.map((label, i) => (
                <div key={label}><span>{label}</span><b className={i === 2 ? 'is-offer' : undefined}>{stats[i]}</b></div>
              ))}
            </div>
            <div className="ln-preview-card">
              <div className="ln-preview-title"><span>{copy.tour.replies} <em>{left}</em></span><small>{copy.preview.newest} ↓</small></div>
              {rows.map((row, i) => (
                <div key={row.company} className="ln-preview-reply">
                  <div><b>{row.short.subject}</b><small>{row.short.meta}</small></div>
                  <div className="ln-preview-change">
                    {replies[i] === 'pending' && <><Chip status="applied" label={copy.statuses.applied} /><ArrowRight className="icon" size={14} aria-hidden="true" /><Chip status={row.to} label={copy.statuses[row.to]} /></>}
                    {replies[i] === 'marked' && <Chip status={row.to} label={copy.statuses[row.to]} />}
                    {replies[i] === 'ignored' && copy.preview.ignored}
                  </div>
                </div>
              ))}
            </div>
            <div className="ln-preview-pair">
              <div className="ln-preview-card">
                <div className="ln-preview-title">{copy.tour.comingUp}</div>
                {copy.tour.agenda.map((item) => (
                  <div key={item.who} className={item.urgent ? 'ln-preview-agenda is-urgent' : 'ln-preview-agenda'}>
                    <div>{item.what}<small>{item.who}</small></div>
                    <span>{item.urgent ? copy.preview.overdue : copy.preview.thursday}</span>
                  </div>
                ))}
              </div>
              <div className="ln-preview-card">
                <div className="ln-preview-title">{copy.tour.waiting}</div>
                {copy.tour.waits.map((wait) => (
                  <div key={wait.company} className={wait.late ? 'ln-preview-wait is-late' : 'ln-preview-wait'}>
                    <div>{wait.short}<span>{wait.days}</span></div>
                    <i><b style={{ width: `${wait.share}%` }} /></i>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <a className="ln-preview-link" href={DEMO_URL} target="_blank" rel="noopener noreferrer" aria-label={copy.hero.open} />
      </div>
    </div>
  );
}

/** The board's sample jobs; the first two are the tour's replies. Their dates are in the copy. */
const JOBS: { company: string; role: string; status: SampleStatus }[] = [
  { company: 'Nordlicht Software', role: 'Frontend Developer', status: 'applied' },
  { company: 'Kranich Logistik', role: 'Product Designer', status: 'applied' },
  { company: 'Fjord Studio', role: 'UI Engineer', status: 'applied' },
  { company: 'Kestrel Health', role: 'Product Engineer', status: 'interviewing' },
  { company: 'Solstice Labs', role: 'Design Engineer', status: 'rejected' },
];
/** The board job Open in izipply points at: the earlier Fjord Studio application. */
const LINKED_JOB = 2;
const COLUMNS = ['applied', 'interviewing', 'rejected'] as const;

/** The board's columns. It opens on where the jobs were and moves the ones a reply has changed since. */
function SampleBoard({ copy, statuses, was, onShown, linkedJob }: { copy: LandingCopy; statuses: SampleStatus[]; was: SampleStatus[]; onShown: (statuses: SampleStatus[]) => void; linkedJob: RefObject<HTMLDivElement | null> }) {
  const tour = copy.tour;
  // Runs before the browser paints: the old places are only measured, never shown or announced.
  useLayoutEffect(() => { if (was !== statuses) onShown(statuses); }, [was, statuses, onShown]);
  const column = (name: (typeof COLUMNS)[number]) => {
    const jobs = JOBS.map((_, i) => i).filter((i) => was[i] === name);
    // A job a reply just moved lands at the top of its new column.
    const moved = (i: number) => was[i] !== JOBS[i]!.status;
    return [...jobs.filter(moved), ...jobs.filter((i) => !moved(i))];
  };
  return (
    <Travel watch={was} staged className="ln-board">
      {COLUMNS.map((name) => (
        <div key={name} className={`ln-column s-${name}`}>
          <h3>{tour.columns[name]}</h3>
          <div className="ln-column-jobs">
            {column(name).map((i) => {
              const job = JOBS[i]!;
              return (
                <div key={job.company} className="ln-job-slot" data-travel={job.company} ref={i === LINKED_JOB ? linkedJob : undefined} tabIndex={i === LINKED_JOB ? -1 : undefined}>
                  <article className="ln-job">
                    <div className="ln-job-info"><strong>{job.company}</strong><span>{job.role}</span></div>
                    <div className="ln-job-foot"><Chip status={name} label={copy.statuses[name]} /><span>{tour.dates[i]}</span></div>
                  </article>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </Travel>
  );
}

/** "What needs me today?": the dashboard's views in turn, with sample replies to confirm, ignore and undo. */
export function DashboardTour() {
  const { copy, replies, setReply, reset, tab, choose, advance, paused, setPaused, focusJob } = useDemo();
  const tour = copy.tour;
  const section = useRef<HTMLDivElement>(null);
  const views = useRef<HTMLDivElement>(null);
  const linkedJob = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  // Where each job stood when the board was last open, so a confirmed reply is seen moving its job.
  const [boardWas, setBoardWas] = useState<SampleStatus[]>(() => JOBS.map((job) => job.status));
  const [visible, setVisible] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [hidden, setHidden] = useState(false);
  // Where focus goes after an action: the control that replaced the one just pressed.
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const target = views.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => setVisible((entry?.intersectionRatio ?? 0) >= 0.5), { threshold: 0.5 });
    observer.observe(target);
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  // The tour turns only while it is on screen and the visitor is not pointing at or typing in it.
  useEffect(() => {
    if (paused || !visible || hidden || engaged) return;
    const timer = window.setTimeout(advance, TOUR_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [paused, visible, hidden, engaged, tab, advance]);

  useEffect(() => {
    if (!focusJob || !linkedJob.current) return;
    linkedJob.current.focus({ preventScroll: true });
    linkedJob.current.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [focusJob]);

  useEffect(() => {
    const id = pendingFocus.current;
    pendingFocus.current = null;
    if (id) section.current?.querySelector<HTMLElement>(`[data-focus="${id}"]`)?.focus({ preventScroll: true });
  }, [replies]);

  const act = (index: number, state: ReplyState) => {
    pendingFocus.current = state === 'pending' ? `mark-${index}` : `undo-${index}`;
    setReply(index, state);
  };

  const engage = useCallback(() => {
    const node = section.current;
    // Read after the event settles, so focus moving between two controls inside stays engaged.
    queueMicrotask(() => setEngaged(!!node?.matches(':hover, :focus-within')));
  }, []);

  const statuses = useMemo(() => JOBS.map((job, i) => (i < 2 && replies[i] === 'marked' ? tour.rows[i]!.to : job.status)), [replies, tour]);
  const left = replies.filter((state) => state === 'pending').length;
  useFadeOnChange(count, left);

  return (
    <div ref={section} onPointerEnter={engage} onPointerLeave={engage} onFocus={engage} onBlur={engage}>
      <Travel watch={tab} className="ln-tabs ln-tour-tabs" role="group" aria-label={tour.tabsLabel}>
        {tour.tabs.map((label, i) => (
          <button key={label} type="button" aria-pressed={tab === i} onClick={() => choose(i)}>{label}{tab === i && <TabLine />}</button>
        ))}
        <button type="button" className="ln-tour-toggle" onClick={() => setPaused(!paused)}>
          {paused ? <Play className="icon" size={14} aria-hidden="true" /> : <Pause className="icon" size={14} aria-hidden="true" />}{paused ? tour.play : tour.pause}
        </button>
      </Travel>
      <div className="ln-views" ref={views} onClick={() => setPaused(true)}><Glide watch={tab} swap={tab}>
        {tab <= 1 && (
          <div className={tab === 1 ? 'ln-inbox is-single' : 'ln-inbox'}>
            <div className="ln-panel">
              <div className="ln-panel-head">
                <h3>{tour.replies} <span ref={count} className="ln-count" aria-live="polite">{left}</span></h3>
                <button type="button" className="btn quiet" onClick={() => { pendingFocus.current = null; reset(); }}>{tour.reset}</button>
              </div>
              {tour.rows.map((row, i) => {
                const state = replies[i]!;
                return (
                  <article key={row.company} className="ln-reply">
                    <div className="ln-reply-head">
                      <div><b>{row.company}</b> <span>· {row.role}</span></div>
                      <span>{row.when}</span>
                    </div>
                    <div className="ln-reply-subject">{row.subject}</div>
                    <p>{row.body}</p>
                    <Glide watch={state} className="ln-reply-foot">
                      {state === 'marked' ? <Chip status={row.to} label={copy.statuses[row.to]} /> : <Chip status="applied" label={copy.statuses.applied} />}
                      <span className="ln-reply-notice" aria-live="polite">{state !== 'pending' && <span className="ln-enter">{state === 'marked' ? row.moved : tour.ignored}</span>}</span>
                      {state === 'pending' ? (
                        <div className="ln-reply-actions">
                          <button type="button" className="btn quiet" onClick={() => act(i, 'ignored')}>{tour.ignore}</button>
                          <button type="button" className={i === 0 ? 'btn primary' : 'btn'} data-focus={`mark-${i}`} onClick={() => act(i, 'marked')}>{row.mark}</button>
                        </div>
                      ) : (
                        <button type="button" className="btn" data-focus={`undo-${i}`} onClick={() => act(i, 'pending')}>{tour.undo}</button>
                      )}
                    </Glide>
                  </article>
                );
              })}
            </div>
            {tab === 0 && (
              <div className="ln-inbox-side">
                <div className="ln-panel">
                  <h3>{tour.comingUp}</h3>
                  {tour.agenda.map((item) => (
                    <div key={item.who} className="ln-agenda">
                      <div>{item.what}<p>{item.who}</p></div>
                      <span className={item.urgent ? 'is-urgent' : undefined}>{item.when}</span>
                    </div>
                  ))}
                </div>
                <div className="ln-panel">
                  <h3>{tour.waiting}</h3>
                  {tour.waits.map((wait) => (
                    <div key={wait.company} className={wait.late ? 'ln-wait is-late' : 'ln-wait'}>
                      <div>{wait.company}<span>{wait.days}</span></div>
                      <i><b style={{ width: `${wait.share}%` }} /></i>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {tab <= 1 && <p className="ln-small ln-tour-note">{tour.note}</p>}
        {tab === 2 && (
          <div>
            <SampleBoard copy={copy} statuses={statuses} was={boardWas} onShown={setBoardWas} linkedJob={linkedJob} />
            <p className="ln-tour-note">{tour.boardNote}</p>
          </div>
        )}
        {tab === 3 && (
          <div>
            <h3 className="ln-week">{tour.week}</h3>
            <div className="ln-calendar">
              {tour.days.map((day) => (
                <div key={day.day} className="ln-day">
                  {day.day}
                  <div className={`ln-event is-${day.tone}`} style={{ marginTop: day.offset }}>{day.what}<p>{day.who}</p></div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Glide></div>
    </div>
  );
}

const LISTING_ICON = { new: Circle, applied: Send, other: ArrowLeftRight, rejected: X };

/** The side panel beside a LinkedIn search: every job on the page, each opening in its place. */
export function SidePanelExample() {
  const { copy: { panel: copy }, openJob } = useDemo();
  const [picked, setPicked] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // Where focus goes after an action: the control that replaced the one just pressed.
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const id = pendingFocus.current;
    pendingFocus.current = null;
    if (id) root.current?.querySelector<HTMLElement>(`[data-focus="${id}"]`)?.focus({ preventScroll: true });
  }, [picked]);

  const show = (index: number | null) => {
    pendingFocus.current = index === null ? `job-${picked}` : 'back';
    setPicked(index);
  };
  const mark = (item: LandingCopy['panel']['listings'][number]) => {
    const Glyph = LISTING_ICON[item.tone];
    return <span className="ln-side-mark"><Glyph className="icon" size={14} aria-hidden="true" />{item.mark}</span>;
  };

  return (
    <div ref={root} className="ln-side" role="group" aria-label={copy.label}>
      <Lockup className="ln-side-lockup" />
      <h3>{copy.headline}</h3>
      <Travel watch={picked} className="ln-side-strip" aria-hidden="true">
        {copy.listings.map((item, i) => <i key={`${item.place} ${item.role}`} className={`is-${item.tone}`}>{i === picked && <b data-travel="open" />}</i>)}
      </Travel>
      <ul>
        {copy.listings.map((item, i) => (
          <li key={`${item.place} ${item.role}`} className={`is-${item.tone}`}><Glide watch={i === picked}>
            {i === picked ? (
              <div className="ln-side-open">
                <div className="ln-side-top">
                  {mark(item)}
                  <button type="button" data-focus="back" onClick={() => show(null)}>{copy.back}<ChevronUp className="icon" size={14} aria-hidden="true" /></button>
                </div>
                <h4>{item.role}</h4>
                <p>{item.place}</p>
                {item.tone === 'applied' && (
                  <a className="btn primary" href="#try" onClick={(event) => { event.preventDefault(); openJob(); }}><SquareArrowOutUpRight className="icon" size={16} aria-hidden="true" />{copy.open}</a>
                )}
                {item.detail && <p className="ln-side-detail">{item.detail}</p>}
              </div>
            ) : (
              <button type="button" className="ln-side-row" data-focus={`job-${i}`} onClick={() => show(i)}>
                <span className="ln-side-meta">{mark(item)}<span>{item.place}</span></span>
                <strong>{item.role}</strong>
                <ChevronDown className="icon" size={14} aria-hidden="true" />
              </button>
            )}
          </Glide></li>
        ))}
      </ul>
    </div>
  );
}
