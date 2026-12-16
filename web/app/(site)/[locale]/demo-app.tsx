'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Lockup } from '@shared-ui/brand';
import type { WaitlistLocale } from '@/lib/waitlist';
import { DEMO, type Demo, type JobStatus } from './demo';
import { AnalyticsView, Chip, ICON, Icon } from './demo-parts';

type View = 'home' | 'jobs' | 'analytics' | 'settings';

interface ReplyRow {
  id: string;
  company: string;
  subject: string;
  status: JobStatus;
}

interface JobRow {
  id: string;
  company: string;
  role: string;
  meta: string;
  status: JobStatus;
}

function initialReplies(demo: Demo): ReplyRow[] {
  return demo.today.replyRows.map((row, index) => ({ ...row, id: `reply-${index}-${row.company}` }));
}

function initialJobs(demo: Demo): JobRow[] {
  return demo.board.columns.flatMap((column) =>
    column.cards.map((card, index) => ({
      ...card,
      id: `job-${column.status}-${index}-${card.company}`,
      status: column.status,
    })),
  );
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/**
 * The interactive demo shown in the landing hero and on /[locale]/demo. Everything lives in React
 * state: nothing is sent, stored or read from the browser, and Reset returns to the starting data.
 */
export function DemoApp({ locale, variant = 'hero' }: { locale: WaitlistLocale; variant?: 'hero' | 'page' }) {
  const demo = DEMO[locale];
  const t = demo.today;
  const [view, setView] = useState<View>('home');
  const [replies, setReplies] = useState<ReplyRow[]>(() => initialReplies(demo));
  const [jobs, setJobs] = useState<JobRow[]>(() => initialJobs(demo));
  const [formOpen, setFormOpen] = useState(false);
  const [company, setCompany] = useState('');
  const [title, setTitle] = useState('');
  const [live, setLive] = useState('');
  const nextId = useRef(0);

  const dueCount = t.scheduleRows.filter((row) => row.due).length;
  const needsYou = replies.length + dueCount;
  const meta = needsYou === 0 ? t.metaNone : needsYou === 1 ? t.metaOne : t.metaMany.replace('{n}', String(needsYou));

  const navItems: { id: View; icon: string; label: string }[] = [
    { id: 'home', icon: ICON.today, label: demo.app.today },
    { id: 'jobs', icon: ICON.jobs, label: demo.app.jobs },
    { id: 'analytics', icon: ICON.analytics, label: demo.app.analytics },
    { id: 'settings', icon: ICON.settings, label: demo.app.settings },
  ];

  function acceptReply(row: ReplyRow) {
    setReplies((current) => current.filter((item) => item.id !== row.id));
    setJobs((current) => current.map((job) => (job.company === row.company ? { ...job, status: row.status } : job)));
    setLive(fill(demo.messages.accepted, { company: row.company }));
  }

  function ignoreReply(row: ReplyRow) {
    setReplies((current) => current.filter((item) => item.id !== row.id));
    setLive(fill(demo.messages.ignored, { company: row.company }));
  }

  function resetDemo() {
    setReplies(initialReplies(demo));
    setJobs(initialJobs(demo));
    setView('home');
    setFormOpen(false);
    setCompany('');
    setTitle('');
    setLive(demo.messages.reset);
  }

  function closeForm() {
    setFormOpen(false);
    setCompany('');
    setTitle('');
  }

  function submitJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextCompany = company.trim();
    const nextTitle = title.trim();
    if (!nextCompany || !nextTitle) return;
    const id = `new-job-${nextId.current}`;
    nextId.current += 1;
    setJobs((current) => [
      { id, company: nextCompany, role: nextTitle, meta: demo.jobsView.addedMeta, status: 'filled' },
      ...current,
    ]);
    closeForm();
    setView('jobs');
    setLive(fill(demo.messages.added, { company: nextCompany, title: nextTitle }));
  }

  return (
    <div className={`lp-today ${variant === 'page' ? 'lp-today--page' : ''}`}>
      <aside className="lp-today-side">
        <Lockup className="lp-today-lockup" />
        <nav aria-label={demo.app.nav}>
          <ul className="lp-today-nav">
            {navItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="lp-today-nav-btn"
                  aria-current={view === item.id ? 'page' : undefined}
                  onClick={() => setView(item.id)}
                >
                  <Icon d={item.icon} />
                  {item.label}
                  {item.id === 'home' && needsYou > 0 && <span className="iz-count iz-count--attention">{needsYou}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <button type="button" className="lp-reset" onClick={resetDemo}>
          <Icon d={ICON.reset} />
          {demo.app.reset}
        </button>
      </aside>

      <div className="lp-today-main">
        {view === 'home' && (
          <>
            <div className="lp-today-head">
              <div>
                <p className="lp-today-title">{t.title}</p>
                <p className="lp-today-meta">{meta}</p>
              </div>
              <button
                type="button"
                className="iz-btn iz-btn--sm"
                aria-expanded={formOpen}
                aria-controls="demo-add-job"
                onClick={() => setFormOpen((open) => !open)}
              >
                <Icon d={ICON.plus} />
                {demo.app.addJob}
              </button>
            </div>
            {formOpen && (
              <form id="demo-add-job" className="lp-demo-add" onSubmit={submitJob}>
                <p className="lp-demo-add-title">{demo.addJobForm.heading}</p>
                <div className="lp-demo-add-fields">
                  <label className="lp-demo-field">
                    <span>{demo.addJobForm.company}</span>
                    <input name="company" value={company} onChange={(event) => setCompany(event.target.value)} autoComplete="off" autoFocus />
                  </label>
                  <label className="lp-demo-field">
                    <span>{demo.addJobForm.title}</span>
                    <input name="title" value={title} onChange={(event) => setTitle(event.target.value)} autoComplete="off" />
                  </label>
                </div>
                <div className="lp-demo-add-actions">
                  <button type="button" className="iz-btn iz-btn--sm iz-btn--quiet" onClick={closeForm}>{demo.addJobForm.cancel}</button>
                  <button
                    type="submit"
                    className="iz-btn iz-btn--sm iz-btn--primary"
                    disabled={!company.trim() || !title.trim()}
                  >
                    {demo.addJobForm.submit}
                  </button>
                </div>
              </form>
            )}
            <div className="lp-today-grid">
              <section className="iz-card lp-card lp-replies">
                <p className="iz-card-title">
                  {t.replies} <span className={`iz-count ${replies.length > 0 ? 'iz-count--attention' : ''}`}>{replies.length}</span>
                </p>
                {replies.length === 0 ? (
                  <p className="lp-demo-empty">{t.allClear}</p>
                ) : (
                  <ul className="lp-reply-list">
                    {replies.map((row) => (
                      <li key={row.id}>
                        <span className="lp-reply-icon"><Icon d={ICON.mail} /></span>
                        <span className="lp-row-main">
                          <b>{row.company}</b>
                          <span>{row.subject}</span>
                        </span>
                        <span className="lp-reply-decide">
                          <span className="lp-suggest">
                            {t.suggested} <Chip status={row.status}>{demo.status[row.status]}</Chip>
                          </span>
                          <span className="lp-reply-actions">
                            <button type="button" className="iz-btn iz-btn--sm iz-btn--primary" onClick={() => acceptReply(row)}>
                              {t.accept}
                            </button>
                            <button type="button" className="iz-btn iz-btn--sm iz-btn--quiet" onClick={() => ignoreReply(row)}>
                              {t.ignore}
                            </button>
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <div className="lp-today-col">
                <section className="iz-card lp-card">
                  <p className="iz-card-title">{t.schedule}</p>
                  <ul className="lp-rows">
                    {t.scheduleRows.map((row) => (
                      <li key={row.company}>
                        <span className="lp-row-main">
                          <b>{row.kind}</b>
                          <span>{row.company}</span>
                        </span>
                        {row.due ? <Chip status="attention">{row.when}</Chip> : <span className="lp-row-when">{row.when}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
                <section className="iz-card lp-card">
                  <p className="iz-card-title">{t.waiting}</p>
                  <ul className="lp-rows">
                    {t.waitingRows.map((row) => (
                      <li key={row.company}>
                        <span className="lp-row-main">
                          <b>{row.company}</b>
                          <span>{row.role}</span>
                        </span>
                        <span className="lp-row-when">{row.when}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          </>
        )}

        {view === 'jobs' && (
          <>
            <div className="lp-today-head">
              <div>
                <p className="lp-today-title">{demo.app.jobs}</p>
                <p className="lp-today-meta">{demo.jobsView.meta}</p>
              </div>
            </div>
            <div className="lp-board lp-demo-board">
              {demo.board.columns.map((column) => {
                const cards = jobs.filter((job) => job.status === column.status);
                return (
                  <div key={column.status} className="lp-column" data-status={column.status}>
                    <p className="lp-column-head">
                      <span className="iz-dot" data-s={column.status} />
                      {column.name}
                      <span className="iz-count">{cards.length}</span>
                    </p>
                    {cards.map((card) => (
                      <div key={card.id} className="lp-job">
                        <b>{card.role}</b>
                        <span>{card.company}</span>
                        <span className="lp-job-meta">{card.meta}</span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {view === 'analytics' && <AnalyticsView locale={locale} />}

        {view === 'settings' && (
          <>
            <div className="lp-today-head">
              <div>
                <p className="lp-today-title">{demo.app.settings}</p>
                <p className="lp-today-meta">{demo.settingsView.meta}</p>
              </div>
            </div>
            <section className="iz-card lp-card">
              <ul className="lp-rows">
                {demo.settingsView.rows.map((row) => (
                  <li key={row.label}>
                    <span className="lp-row-main">
                      <b>{row.label}</b>
                      <span>{row.value}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>

      <p className="lp-sr" role="status" aria-live="polite" aria-atomic="true">{live}</p>
    </div>
  );
}
