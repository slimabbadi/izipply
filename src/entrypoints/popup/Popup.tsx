import { launch } from '@/lib/tasks';
import { sendToTab } from '@/lib/messaging';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { browser } from 'wxt/browser';
import type { Application, FillReport, FormInfo, Message, PageInfo, Status } from '@/lib/types';
import { STATUSES, STATUS_LABEL } from '@/lib/types';
import { scoreAtsFit } from '@/lib/ats-fit';
import type { AtsFitResult } from '@/lib/ats-fit';
import { relativeDay, sentSince, startOfDay, startOfWeek } from '@/lib/dates';
import { useStore } from '@/ui/useStore';
import { Lockup } from '@/ui/brand';
import { Icon } from '@/ui/icons';
import { statusColor } from '@/ui/status';
import { findApplication, updateApplication, updateSettings } from '@/lib/store';
import { serverJobLink, serverLink } from '@/lib/sync-status';
import { useSyncStatus } from '@/ui/useSyncStatus';
import { SyncPill } from '@/ui/SyncPill';
import { RESUME_FIT } from '@/lib/vocab';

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

/** Page messages about the tab itself go to the top frame; a fill has to reach every frame. */
async function send<T>(msg: unknown, frameId?: number): Promise<T | undefined> {
  const tabId = await activeTabId();
  if (tabId == null) return undefined;
  return sendToTab<T | undefined>(tabId, msg, frameId);
}
const sendTop = <T,>(msg: unknown) => send<T>(msg, 0);

const openTab = (url: string) => {
  launch('opening a tab', () => browser.tabs.create({ url }));
  window.close();
};
const openDashboard = (hash = '') => openTab(browser.runtime.getURL(`/dashboard.html#${hash}`));

/** The keywords a resume lacks are what the owner can act on, so they open under the score. */
function AtsRow({ fit }: { fit: AtsFitResult }) {
  const [open, setOpen] = useState(false);
  const missing = fit.missingKeywords.slice(0, 8);
  return (
    <li>
      <button type="button" className="popup-fit" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="popup-ready-label">{RESUME_FIT}</span>
        <span className="popup-score">{fit.score}</span>
        <span className="popup-ready-value">
          {fit.matchedKeywords.length} matched, {fit.missingKeywords.length} missing
        </span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div className="popup-keywords">
          {missing.length ? (
            <>
              <p>Not in your resume text:</p>
              <ul aria-label="Missing keywords">
                {missing.map((word) => <li key={word}>{word}</li>)}
              </ul>
            </>
          ) : (
            <p>Your resume text covers every keyword found.</p>
          )}
        </div>
      )}
    </li>
  );
}

export function Popup() {
  const data = useStore();
  const sync = useSyncStatus();
  const [page, setPage] = useState<PageInfo | null>(null);
  const [form, setForm] = useState<FormInfo | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  // Today's goal is decided once per popup open, from the day it was last shown.
  const [goal, setGoal] = useState<{ count: number; target: number } | null>(null);
  const goalChecked = useRef(false);

  const say = (text: string, error = false) => setNotice({ text, error });

  const loadPage = () =>
    sendTop<PageInfo>({ type: 'page-info' })
      .then((info) => {
        setPage(info ?? null);
        setLoading(false);
      })
      .catch(() => {
        setUnreachable(true);
        setLoading(false);
      });

  // The form may sit in an embedded frame, so this goes to all of them. Without an answer the row is left out.
  const loadForm = () =>
    send<FormInfo>({ type: 'form-info' }).then(
      (info) => setForm(typeof info?.fields === 'number' ? info : null),
      (error) => console.warn('izipply: couldn’t count the form fields', error),
    );

  useEffect(() => {
    launch('reading the page', loadPage);
    launch('reading the form', loadForm);
  }, []);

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
    setBusy(true);
    setNotice(null);
    try {
      const report = await send<FillReport>({ type: 'fill' });
      if (!report) say('No application form found on this page.');
      else say(`Filled ${report.filled} fields.${report.needsYou ? ` ${report.needsYou} required ones need you.` : ''}`);
    } catch {
      say('No application form found on this page. If you just installed izipply, reload the page.');
    } finally {
      setBusy(false);
      launch('reading the page', loadPage);
      launch('reading the form', loadForm);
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
    setNotice(null);
    try {
      await sendTop({ type });
      say(done);
      launch('reading the page', loadPage);
    } catch {
      say('Couldn’t read this page. Reload it and try again.', true);
    }
  }

  /** Opens the field-by-field panel on the page, then gets out of its way. */
  async function openPanel() {
    setOpening(true);
    setNotice(null);
    try {
      const opened = await sendTop<boolean>(OPEN_PANEL);
      if (opened !== true) throw new Error('The page didn’t open the panel.');
      window.close();
    } catch {
      say('Couldn’t open the panel here. Reload this page and try again.', true);
    } finally {
      setOpening(false);
    }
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

  const enabled = data?.settings.enabled !== false;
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
  const fit = useMemo(
    () => (hasPosting && resumeText ? scoreAtsFit({ resumeText, title, postingText, requirements, tasks }) : undefined),
    [hasPosting, resumeText, title, postingText, requirements, tasks],
  );
  const canAct = !!page && !unreachable;
  const locked = busy || opening;
  const sentToday = sentSince(apps, startOfDay());
  const target = data?.settings.dailyGoal ?? 0;

  return (
    <div className="popup">
      <div className="popup-head">
        <span className="popup-wordmark">
          <Lockup />
          <span className="sr-only">izipply</span>
        </span>
        {sync && <SyncPill status={sync} onClick={() => openDashboard('settings')} />}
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
        <label className="popup-toggle" title="Fill and track on all sites">
          <span aria-hidden="true">{enabled ? 'Active' : 'Paused'}</span>
          <input type="checkbox" role="switch" aria-label="Fill and track on all sites" checked={data?.settings.enabled ?? true}
            disabled={!data || busy}
            onChange={(e) => launch('switching izipply', () => toggleEnabled(e.target.checked))} />
        </label>
      </div>

      <div className="popup-body">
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
            {unreachable ? (
              <div className="popup-job">
                <p className="popup-job-company">Can’t read this page</p>
                <p className="popup-note">
                  Browser pages and the Chrome Web Store are off-limits, so the panel can’t open here. Pages opened
                  before installing izipply need a reload.
                </p>
              </div>
            ) : loading ? (
              <p className="popup-note">Looking at this page…</p>
            ) : page ? (
              <div className="popup-job">
                <span className="popup-job-company">{company || title || 'This page'}</span>
                {company && title && <span className="popup-job-role">{title}</span>}
                {place && <span className="popup-job-meta">{place}</span>}
                {chips.length > 0 && (
                  <ul className="popup-chips" aria-label="Posting details">
                    {chips.map((chip) => <li key={chip}>{chip}</li>)}
                  </ul>
                )}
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
            ) : (
              <p className="popup-note">No job details on this page. Open the panel to see what izipply can fill.</p>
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
                {fit ? (
                  <AtsRow fit={fit} />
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
                onClick={() => launch('filling the form', fill)} disabled={locked || !canAct}>
                {busy ? 'Filling…' : 'Fill this form'}
                <kbd aria-hidden="true">Alt+Shift+F</kbd>
              </button>
              <button className="btn" type="button" onClick={() => launch('opening the panel', openPanel)} disabled={locked || !canAct}>
                {opening ? 'Opening…' : 'Open field panel'}
              </button>
              <div className="pair">
                <button className="btn" type="button" onClick={() => launch('marking the job applied', () => act('mark-applied', 'Marked as applied.'))}
                  disabled={locked || !canAct}>
                  Mark as applied
                </button>
                <button className="btn" type="button" onClick={() => launch('saving the job', () => act('save-job', 'Saved for later.'))}
                  disabled={locked || !canAct || !!tracked}
                  title={tracked ? 'This job is already tracked' : undefined}>
                  Save for later
                </button>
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
