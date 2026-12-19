import { launch } from '@/lib/tasks';
import { sendToTab } from '@/lib/messaging';
import { lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { browser } from 'wxt/browser';
import type { Application, FillReport, FormInfo, Message, PageInfo, Status } from '@/lib/types';
import { STATUSES, STATUS_LABEL } from '@/lib/types';
import { applicationStreak, relativeDay, sentSince, startOfDay, startOfWeek, streakText } from '@/lib/dates';
import { useStore } from '@/ui/useStore';
import { Icon } from '@/ui/icons';
import { Lockup } from '@/ui/brand';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { statusColor } from '@/ui/status';
import { findApplication, updateApplication, updateSettings } from '@/lib/store';
import { serverJobLink, serverLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { useSyncStatus } from '@/ui/useSyncStatus';
import { SyncPill } from '@/ui/SyncPill';
import { RESUME_FIT } from '@/lib/vocab';
import { NOTIFICATION_KIND_LABEL, NOTIFICATION_KIND_STATUS } from '@/lib/notifications';
import { markAllSeen } from '@/lib/notifications-state';
import type { WaitingNotifications } from '@/lib/notifications-state';
import { useWaitingNotifications } from '@/ui/useNotifications';
import { isLinkedInJobsPage, LINKEDIN_HOST } from '@/lib/linkedin-match';
import { setToolEnabled, TOOLS, watchToolEnabled } from '@/lib/tools';
import { canOpenSidePanel, openSidePanel } from '@/lib/side-panel';

const PopupFit = lazy(() => import('./PopupFit').then((module) => ({ default: module.PopupFit })));

/** The injected panel answers this in the page's top frame. */
const OPEN_PANEL: Message = { type: 'open-panel' };

interface Notice {
  text: string;
  error?: boolean;
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

/** LinkedIn jobs pages that show results rather than one posting. */
const LINKEDIN_SEARCH_PATH = /^\/jobs(?:\/?$|\/(?:search|search-results|collections)(?:\/|$))/;

/**
 * What izipply sees on the page. LinkedIn's own jobs-page detector separates postings from search lists; on other
 * sites the job extraction's ATS detection or posting details (requirements, tasks or company metadata) mark a
 * posting. An application form is its own page context. Unknown pages are none.
 */
function pageContext(page: PageInfo, form: FormInfo | null) {
  const url = URL.parse(page.job.url) ?? undefined;
  const linkedIn = !!url && isLinkedInJobsPage(url);
  const linkedInHost = !!url && (url.hostname === LINKEDIN_HOST || url.hostname.endsWith(`.${LINKEDIN_HOST}`));
  const searchList = !!url && linkedIn && LINKEDIN_SEARCH_PATH.test(url.pathname);
  const host = url?.hostname.replace(/^www\./, '') ?? '';
  const meta = page.job.companyMeta ?? {};
  const ats = page.job.source !== '' && page.job.source !== host;
  const details = !!(page.job.requirements?.length || page.job.tasks?.length
    || meta.employmentType || meta.salary || meta.workMode);
  const posting = linkedInHost ? linkedIn && !searchList : ats || details;
  const hasForm = page.hasForm || form !== null;
  return { posting, searchList, hasForm, fields: hasForm ? form?.fields : undefined };
}

/** The newest waiting mail, compact at the top of the popup; each row opens its job or Today on the server. */
function PopupNew({ waiting, sync, openUrl }: {
  waiting: WaitingNotifications;
  sync?: SyncStatus;
  openUrl: (url: string) => void;
}) {
  const rows = waiting.events.slice(0, 3);
  const more = waiting.total - rows.length;
  return (
    <section className="popup-new" aria-labelledby="popup-new-h">
      <div className="popup-new-head">
        <h2 id="popup-new-h">New</h2>
        <span className="popup-new-count">{waiting.total}</span>
      </div>
      <ul className="popup-new-list">
        {rows.map((event) => {
          const link = sync && serverLink(sync, event.jobId ? `/jobs/${encodeURIComponent(event.jobId)}` : '/');
          const label = NOTIFICATION_KIND_LABEL[event.kind];
          const status = NOTIFICATION_KIND_STATUS[event.kind];
          return (
            <li key={event.id}>
              <button type="button" className="popup-new-row" disabled={!link}
                onClick={() => { if (link) openUrl(link); }}>
                <span className="popup-new-what">
                  {event.company ? (
                    <span className="popup-new-company">{event.company}</span>
                  ) : !event.title && <span className="popup-new-company">Unknown company</span>}
                  {event.title && <span className="popup-new-role">{event.title}</span>}
                </span>
                <span className="popup-new-meta">
                  <span className={`status s-${status}`}>{label}</span>
                  <span className="popup-new-when">{relativeDay(event.at)}</span>
                </span>
              </button>
            </li>
          );
        })}
        {more > 0 && <li className="popup-new-more">and {more} more</li>}
      </ul>
    </section>
  );
}

export interface PopupViewProps {
  /** The popup itself closes itself on navigation; the side panel keeps its window and leaves the page alone. */
  mode?: 'popup' | 'sidepanel';
  /** In the side panel, the active tab of the host window. */
  tabId?: number;
  /** The host window id, already captured while the popup is open, for the side panel button's user gesture. */
  windowId?: number;
  /** Changes when the side panel's active tab navigates or changes, so the page is read again. */
  revision?: number;
  /** In the side panel, switches straight to the Fields tab instead of injecting a second panel over the page. */
  onOpenFields?: () => void;
}

export function Popup() {
  return <PopupView mode="popup" />;
}

export function PopupView({ mode = 'popup', tabId, windowId: hostWindowIdProp, revision = 0, onOpenFields }: PopupViewProps) {
  const sidePanelMode = mode === 'sidepanel';
  const data = useStore();
  const sync = useSyncStatus();
  const waiting = useWaitingNotifications();
  const [page, setPage] = useState<PageInfo | null>(null);
  const [form, setForm] = useState<FormInfo | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [hostWindowId, setHostWindowId] = useState<number | null>(hostWindowIdProp ?? null);
  // Today's goal is decided once per popup open, from the day it was last shown.
  const [goal, setGoal] = useState<{ count: number; target: number } | null>(null);
  const goalChecked = useRef(false);
  const [highlighter, setHighlighter] = useState<boolean>();
  const [highlighterBusy, setHighlighterBusy] = useState(false);
  const generation = useRef(0);

  const say = (text: string, error = false) => setNotice({ text, error });

  const openTab = (url: string) => {
    launch('opening a tab', () => browser.tabs.create({ url }));
    if (!sidePanelMode) window.close();
  };
  const openDashboard = (hash = '') => openTab(browser.runtime.getURL(`/dashboard.html#${hash}`));

  /** Page messages about the tab itself go to the top frame; a fill has to reach every frame. */
  const send = useCallback(async <T,>(msg: unknown, frameId?: number): Promise<T | undefined> => {
    const id = sidePanelMode ? tabId : await activeTabId();
    if (id == null) return undefined;
    return sendToTab<T | undefined>(id, msg, frameId);
  }, [sidePanelMode, tabId]);
  const sendTop = useCallback(<T,>(msg: unknown) => send<T>(msg, 0), [send]);

  const loadPage = useCallback((gen = generation.current) =>
    sendTop<PageInfo>({ type: 'page-info' }).then(
      (info) => {
        if (gen !== generation.current) return;
        setPage(info ?? null);
        setLoading(false);
      },
      () => {
        if (gen !== generation.current) return;
        setUnreachable(true);
        setLoading(false);
      },
    ), [sendTop]);

  // The form may sit in an embedded frame, so this goes to all of them. Without an answer the row is left out.
  const loadForm = useCallback((gen = generation.current) =>
    send<FormInfo>({ type: 'form-info' }).then(
      (info) => {
        if (gen === generation.current) setForm(typeof info?.fields === 'number' ? info : null);
      },
      (error) => {
        if (gen === generation.current) console.warn('izipply: couldn’t count the form fields', error);
      },
    ), [send]);

  useEffect(() => {
    if (hostWindowIdProp != null) {
      setHostWindowId(hostWindowIdProp);
      return;
    }
    if (sidePanelMode) return;
    let alive = true;
    launch('finding the active window', async () => {
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (alive) setHostWindowId(tab?.windowId ?? null);
      } catch (error) {
        console.error('izipply: could not find the active window:', error);
      }
    });
    return () => { alive = false; };
  }, [hostWindowIdProp, sidePanelMode]);

  useEffect(() => {
    launch('clearing the notification badge', markAllSeen);
  }, []);

  useEffect(() => {
    const gen = ++generation.current;
    setPage(null);
    setForm(null);
    setUnreachable(false);
    setLoading(true);
    setNotice(null);
    setBusy(false);
    setOpening(false);
    launch('reading the page', () => loadPage(gen));
    launch('reading the form', () => loadForm(gen));
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate in-flight page reads when this tab changes
      if (generation.current === gen) generation.current++;
    };
  }, [loadPage, loadForm, revision]);

  // The LinkedIn highlighter is the tool setting the Tools page writes, so both controls stay in step.
  useEffect(() => watchToolEnabled(
    TOOLS.linkedinHighlighter,
    (value) => setHighlighter(value),
    () => setNotice({ text: 'Couldn’t load the LinkedIn highlighter setting.', error: true }),
  ), []);

  // At most once per local day, and only when the owner left the prompt on. Recording the day as
  // seen means dismissing it early or reopening the popup later the same day keeps it hidden.
  useEffect(() => {
    if (!data || goalChecked.current) return;
    goalChecked.current = true;
    const day = startOfDay();
    if (!data.settings.dailyGoalPrompt || data.settings.dailyGoal <= 0 || data.settings.lastGoalSeen === day) return;
    setGoal({ count: sentSince(data.applications, day), target: data.settings.dailyGoal });
    void updateSettings({ lastGoalSeen: day }).catch((error) => {
      console.error('izipply: couldn’t record that today’s goal was shown', error);
    });
  }, [data]);

  async function fill() {
    const gen = generation.current;
    setBusy(true);
    setNotice(null);
    try {
      const report = await send<FillReport>({ type: 'fill' });
      if (gen !== generation.current) return;
      if (!report) say('No application form found on this page.');
      else say(`Filled ${report.filled} fields.${report.needsYou ? ` ${report.needsYou} required ones need you.` : ''}`);
    } catch {
      if (gen !== generation.current) return;
      say('No application form found on this page. If you just installed izipply, reload the page.');
    } finally {
      if (gen === generation.current) {
        setBusy(false);
        launch('reading the page', () => loadPage(gen));
        launch('reading the form', () => loadForm(gen));
      }
    }
  }

  function changeStatus(job: Application, status: Status) {
    setNotice(null);
    updateApplication(job.id, { status }).catch((error) => {
      console.error('izipply: could not change the status:', error);
      say('Couldn’t change the status. Try again.', true);
    });
  }

  async function act(type: 'mark-applied' | 'save-job', done: string) {
    const gen = generation.current;
    setNotice(null);
    try {
      await sendTop({ type });
      if (gen !== generation.current) return;
      say(done);
      launch('reading the page', () => loadPage(gen));
    } catch {
      if (gen !== generation.current) return;
      say('Couldn’t read this page. Reload it and try again.', true);
    }
  }

  /** Opens the field-by-field panel on the page (or switches to the Fields tab inside the side panel). */
  async function openPanel() {
    if (onOpenFields) {
      onOpenFields();
      return;
    }
    const gen = generation.current;
    setOpening(true);
    setNotice(null);
    try {
      const opened = await sendTop<boolean>(OPEN_PANEL);
      if (gen !== generation.current) return;
      if (opened !== true) throw new Error('The page didn’t open the panel.');
      if (!sidePanelMode) window.close();
    } catch {
      if (gen !== generation.current) return;
      say('Couldn’t open the panel here. Reload this page and try again.', true);
    } finally {
      if (gen === generation.current) setOpening(false);
    }
  }

  /** Calls Chrome's side panel API straight from the click, while the browser still counts the user gesture. */
  function openInSidePanel() {
    setNotice(null);
    if (hostWindowId == null) {
      say('Couldn’t open the side panel. Try again.', true);
      return;
    }
    launch('opening the side panel', () => {
      const win = hostWindowId;
      return openSidePanel(win).then((opened) => {
        if (opened) window.close();
      }).catch((error: unknown) => {
        console.error('izipply: couldn’t open the side panel:', error);
        say('Couldn’t open the side panel. Try again.', true);
      });
    });
  }

  async function toggleEnabled(on: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      await updateSettings({ enabled: on });
      say(on ? 'izipply is on.' : 'izipply is off. Your saved data is kept.');
    } catch {
      say('Could not save the switch. Try again.', true);
    } finally { setBusy(false); }
  }

  async function toggleHighlighter(on: boolean) {
    setHighlighterBusy(true);
    setNotice(null);
    try {
      await setToolEnabled(TOOLS.linkedinHighlighter, on);
    } catch {
      say('Couldn’t save the highlighter setting. Try again.', true);
    } finally { setHighlighterBusy(false); }
  }

  const enabled = data?.settings.enabled !== false;
  const highlighterMismatch = page?.highlighterMismatch === true;
  const showOpenSidePanel = !sidePanelMode && canOpenSidePanel();

  const apps = data?.applications ?? [];
  const boardLink = sync && serverLink(sync, '/board');
  // The stored job stays live while the popup is open; `page.existing` was read once, when it opened.
  const tracked = page
    ? data
      ? findApplication(apps, page.job) ?? apps.find((app) => app.id === page.existing?.id)
      : page.existing
    : undefined;
  const jobLink = sync && tracked && data && serverJobLink(sync, tracked.id);
  const company = page?.job.company || tracked?.company;
  const title = page?.job.title || tracked?.title;
  const place = [page?.job.location || tracked?.location, page?.job.source].filter(Boolean).join(', ');
  // Details kept with the job win over what the page says now: the owner may have corrected them.
  const details = { ...page?.job.companyMeta, ...tracked?.companyMeta };
  const chips = [details.workMode, details.employmentType, details.salary].filter((chip): chip is string => !!chip);
  const requirements = tracked?.requirements ?? page?.job.requirements;
  const tasks = tracked?.tasks ?? page?.job.tasks;
  const postingText = tracked?.postingText;
  const hasPosting = !!(requirements?.length || tasks?.length || postingText?.trim());
  const resumeText = data?.resumeText.trim() ?? '';
  const canAct = !!page && !unreachable;
  const locked = busy || opening;
  const sentToday = sentSince(apps, startOfDay());
  const streak = applicationStreak(apps);
  const target = data?.settings.dailyGoal ?? 0;
  const context = page ? pageContext(page, form) : undefined;
  const isJobPosting = context?.posting ?? false;
  const isJobSearchList = context?.searchList ?? false;
  const hasForm = context?.hasForm ?? false;
  const fields = context?.fields;
  const canFill = hasForm && (fields === undefined || fields > 0);
  // Applying happens on a posting or on its application form, so either can be marked or saved.
  const canTrack = isJobPosting || hasForm;
  const noJobPage = !unreachable && !loading && !!page && !isJobPosting && !isJobSearchList && !hasForm;
  const sees = [
    isJobPosting && 'Job posting',
    isJobSearchList && 'Job search list',
    hasForm && (fields === undefined ? 'Application form' : `Application form, ${fields} ${fields === 1 ? 'field' : 'fields'}`),
  ].filter(Boolean).join(' · ');
  const seesLabel = unreachable ? 'Can’t read this page'
    : loading ? 'Looking at this page…'
    : page ? sees || 'No job here'
    : 'No job details';
  const loadNoteId = unreachable ? 'popup-unreachable-note'
    : loading ? 'popup-loading-note'
    : !page ? 'popup-no-page-note'
    : undefined;
  const fillReasonId = !canAct ? loadNoteId : !canFill ? 'popup-fill-reason' : undefined;
  const markReasonId = !canAct ? loadNoteId : !canTrack ? 'popup-job-reason' : undefined;
  const saveReasonId = !canAct ? loadNoteId
    : [!canTrack && 'popup-job-reason', tracked && 'popup-save-reason'].filter(Boolean).join(' ') || undefined;
  const panelReasonId = !canAct ? loadNoteId : undefined;

  return (
    <div className="popup">
      <div className="popup-head">
        <div className="popup-head-row">
          <span className="popup-wordmark">
            <Lockup />
            <span className="sr-only">izipply</span>
          </span>
          <label className="popup-highlighter" title="Mark matching jobs on LinkedIn">
            <span className="popup-highlighter-label">Highlighter</span>
            <span className="popup-highlighter-state">{highlighter === undefined ? '…' : highlighter ? 'On' : 'Off'}</span>
            <input type="checkbox" role="switch" aria-label="LinkedIn job highlighter" checked={highlighter ?? false}
              disabled={highlighter === undefined || highlighterBusy}
              onChange={(e) => launch('changing the LinkedIn highlighter', () => toggleHighlighter(e.target.checked))} />
          </label>
          <label className="popup-toggle" title="Fill and track on all sites">
            <span aria-hidden="true">{enabled ? 'Active' : 'Paused'}</span>
            <input type="checkbox" role="switch" aria-label="Fill and track on all sites" checked={data?.settings.enabled ?? true}
              disabled={!data || busy}
              onChange={(e) => launch('switching izipply', () => toggleEnabled(e.target.checked))} />
          </label>
        </div>
        {(sync || target > 0 || streak.days > 0) && (
          <div className="popup-head-row popup-head-meta">
            {sync && <SyncPill status={sync} onClick={() => openDashboard('settings')} />}
            {(target > 0 || streak.days > 0) && (
              <span className="popup-head-goals">
                {streak.days > 0 && (
                  <span className="popup-streak" title={streakText(streak)}>
                    <Icon name="calendar" size={13} />
                    <span>{streakText(streak)}</span>
                  </span>
                )}
                {target > 0 && (
                  <span className="popup-meter" role="progressbar" aria-label="Sent today, towards your daily goal"
                    aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(sentToday, target)}
                    aria-valuetext={`${sentToday} of ${target}`} data-met={sentToday >= target || undefined}>
                    <span aria-hidden="true">Today</span>
                    <span className="popup-meter-count" aria-hidden="true">{sentToday}/{target}</span>
                    <span className="popup-meter-track" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, (100 * sentToday) / target)}%` }} />
                    </span>
                  </span>
                )}
              </span>
            )}
          </div>
        )}
      </div>
      {highlighter && highlighterMismatch && (
        <p className="popup-alert" role="status">
          {'Highlighter can\'t find jobs on this page. LinkedIn may have changed its layout.'}
        </p>
      )}

      <div className="popup-body">
        <p className="popup-context">
          <span className="popup-context-label">This page</span>
          <span>{seesLabel}</span>
        </p>
        {waiting.events.length > 0 && <PopupNew waiting={waiting} sync={sync} openUrl={openTab} />}
        {!enabled && (
          <p className="popup-note" role="status">
            Filling and tracking are paused on every site. Turn izipply back on to fill applications and save jobs.
          </p>
        )}

        {enabled && (
          <>
            {goal && (
              <div className="popup-goal" role="status">
                <p>
                  <strong>{goal.count >= goal.target ? 'Daily goal met.' : `${goal.count} of ${goal.target} today.`}</strong>{' '}
                  {goal.count >= goal.target
                    ? `You’ve sent ${goal.count} today.`
                    : `${goal.target - goal.count} ${goal.target - goal.count === 1 ? 'application' : 'applications'} to go.`}
                </p>
                <button className="btn quiet small" type="button" onClick={() => setGoal(null)}>
                  Dismiss
                </button>
              </div>
            )}
            <div className="popup-card">
              {unreachable ? (
                <div className="popup-job">
                  <p className="popup-job-company">Can’t read this page</p>
                  <p className="popup-note" id="popup-unreachable-note">
                    Browser pages and the Chrome Web Store are off-limits, so the panel can’t open here. Pages opened
                    before installing izipply need a reload.
                  </p>
                </div>
              ) : loading ? (
                <p className="popup-note" id="popup-loading-note">Looking at this page…</p>
              ) : page ? (
                isJobSearchList ? (
                  highlighterMismatch ? null : (
                    <p className="popup-note">Job search list: {page.highlighterCount ?? 0} jobs highlighted</p>
                  )
                ) : noJobPage ? (
                  <div className="popup-eyes">
                    <div className="popup-eyes-pair" aria-hidden="true">
                      <span className="popup-eye"><span className="popup-pupil" /></span>
                      <span className="popup-eye"><span className="popup-pupil" /></span>
                    </div>
                    <p className="popup-eyes-copy">No job here. Open a job posting to track it.</p>
                  </div>
                ) : (
                  <div className="popup-job">
                    <span className="popup-job-company">{company || title || 'This page'}</span>
                    {company && title && <span className="popup-job-role">{title}</span>}
                    {place && <span className="popup-job-meta">{place}</span>}
                    {chips.length > 0 && (
                      <ul className="popup-chips" aria-label="Posting details">
                        {chips.map((chip) => <li key={chip}>{chip}</li>)}
                      </ul>
                    )}
                    {postingText?.trim() && <p className="popup-job-meta">Posting text saved from the posting.</p>}
                    <div className="popup-job-state">
                      {tracked ? (
                        <>
                          <span className="status-select" style={{ '--s': statusColor(tracked.status) } as CSSProperties}>
                            <select aria-label="Status" value={tracked.status}
                              onChange={(e) => changeStatus(tracked, e.target.value as Status)}>
                              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                            </select>
                          </span>
                          {tracked.appliedAt && <span className="untracked">{relativeDay(tracked.appliedAt)}</span>}
                        </>
                      ) : (
                        <span className="untracked">Not tracked yet</span>
                      )}
                      {jobLink && (
                        <button className="btn quiet small" type="button" onClick={() => openTab(jobLink)}>
                          Open on your server
                        </button>
                      )}
                    </div>
                  </div>
                )
              ) : (
                <p className="popup-note" id="popup-no-page-note">
                  No job details on this page. Open the panel to see what izipply can fill.
                </p>
              )}

              {canAct && data && (
                <ul className="popup-ready" aria-label="Readiness">
                  <li>
                    <span className={`dot ${form?.ready ? 'on' : ''}`} aria-hidden="true" />
                    <span className="popup-ready-label">Form</span>
                    <span className="popup-ready-value">
                      {form
                        ? `${form.ready} of ${form.fields} ${form.fields === 1 ? 'field' : 'fields'} ready to fill`
                        : page.hasForm ? 'Application form found' : 'No application form found'}
                    </span>
                  </li>
                  <li>
                    <span className={`dot ${data.resume ? 'on' : 'todo'}`} aria-hidden="true" />
                    <span className="popup-ready-label">Resume</span>
                    <span className="popup-ready-value" title={data.resume?.name}>{data.resume?.name ?? 'Not added'}</span>
                    {!data.resume && (
                      <button className="btn quiet small" type="button" onClick={() => openDashboard('profile')}>Add</button>
                    )}
                  </li>
                  {hasPosting && resumeText ? (
                    <LazyBoundary
                      errorAs="li"
                      fallback={
                        <li>
                          <span className="dot todo" aria-hidden="true" />
                          <span className="popup-ready-label">{RESUME_FIT}</span>
                          <span className="popup-ready-value">Scoring…</span>
                        </li>
                      }
                    >
                      <PopupFit resumeText={resumeText} title={title} postingText={postingText} requirements={requirements} tasks={tasks} />
                    </LazyBoundary>
                  ) : hasPosting && (
                    <li>
                      <span className="dot todo" aria-hidden="true" />
                      <span className="popup-ready-label">{RESUME_FIT}</span>
                      <span className="popup-ready-value">Needs your resume text</span>
                      <button className="btn quiet small" type="button" onClick={() => openDashboard('profile')}>Add text</button>
                    </li>
                  )}
                </ul>
              )}

              <div className="popup-actions">
                <button className="btn primary" type="button" aria-keyshortcuts="Alt+Shift+F"
                  onClick={() => launch('filling the form', fill)} disabled={locked || !canAct || !canFill}
                  aria-describedby={fillReasonId}>
                  {busy ? 'Filling…' : 'Fill this form'}
                  <kbd aria-hidden="true">Alt+Shift+F</kbd>
                </button>
                {showOpenSidePanel ? (
                  <div className="pair">
                    <button className="btn" type="button" onClick={() => launch('opening the panel', openPanel)}
                      disabled={locked || !canAct} aria-describedby={panelReasonId}>
                      {opening ? 'Opening…' : 'Open field panel'}
                    </button>
                    <button className="btn" type="button" onClick={openInSidePanel}>
                      Open in side panel
                    </button>
                  </div>
                ) : (
                  <button className="btn" type="button" onClick={() => launch('opening the panel', openPanel)}
                    disabled={locked || !canAct} aria-describedby={panelReasonId}>
                    {opening ? 'Opening…' : 'Open field panel'}
                  </button>
                )}
                <div className="pair">
                  <button className="btn" type="button" onClick={() => launch('marking the job applied', () => act('mark-applied', 'Marked as applied.'))}
                    disabled={locked || !canAct || !canTrack} aria-describedby={markReasonId}
                    title={!canTrack ? 'Only available on a job posting or application form' : undefined}>
                    Mark as applied
                  </button>
                  <button className="btn" type="button" onClick={() => launch('saving the job', () => act('save-job', 'Saved for later.'))}
                    disabled={locked || !canAct || !canTrack || !!tracked}
                    aria-describedby={saveReasonId}
                    title={tracked ? 'This job is already tracked' : !canTrack ? 'Only available on a job posting or application form' : undefined}>
                    Save for later
                  </button>
                </div>
                {canAct && !canFill && (
                  <p className="popup-reason" id="popup-fill-reason">No form fields on this page.</p>
                )}
                {canAct && !canTrack && (
                  <p className="sr-only" id="popup-job-reason">Mark as applied and Save for later need a job posting or application form.</p>
                )}
                {canAct && tracked && (
                  <p className="sr-only" id="popup-save-reason">This job is already tracked.</p>
                )}
              </div>
            </div>
          </>
        )}

        {notice && (
          <p className="popup-message" role={notice.error ? 'alert' : 'status'} data-error={notice.error || undefined}>
            {notice.text}
          </p>
        )}
      </div>

      <div className="popup-foot">
        <span>{sentSince(apps, startOfWeek())} sent this week</span>
        <span className="popup-foot-links">
          <button className="btn quiet small" type="button" onClick={() => (boardLink ? openTab(boardLink) : openDashboard())}>
            {boardLink ? 'Open jobs board' : 'Open dashboard'}
          </button>
          <button className="btn quiet small" type="button" onClick={() => openDashboard('profile')}>
            Edit profile
          </button>
        </span>
      </div>
    </div>
  );
}
