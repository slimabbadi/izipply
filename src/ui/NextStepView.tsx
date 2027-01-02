import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { browser } from 'wxt/browser';
import type { FillReport, Status } from '@/lib/types';
import { STATUSES, STATUS_LABEL } from '@/lib/types';
import { applicationStreak, sentSince, startOfDay, streakText } from '@/lib/dates';
import { sendToTab } from '@/lib/messaging';
import { HIGHLIGHTER_MISMATCH, nextStep, pageContext } from '@/lib/next-step';
import type { JobsCount, NextStepActionId } from '@/lib/next-step';
import { serverJobLink, serverLink, syncPill } from '@/lib/sync-status';
import { findApplication, updateApplication, updateSettings } from '@/lib/store';
import { setToolEnabled, TOOLS, watchToolEnabled } from '@/lib/tools';
import { markAllSeen } from '@/lib/notifications-state';
import { launch } from '@/lib/tasks';
import { REPO } from '@/lib/version';
import { canConfigureSidePanel, canOpenSidePanel, openSidePanel } from '@/lib/side-panel';
import { useStore } from '@/ui/useStore';
import { useSyncStatus } from '@/ui/useSyncStatus';
import { useWaitingNotifications } from '@/ui/useNotifications';
import { Icon } from '@/ui/icons';
import type { IconName } from '@/ui/icons';
import { Lockup, Mark } from '@/ui/brand';
import { SyncPill } from '@/ui/SyncPill';
import { statusColor } from '@/ui/status';
import type { PageSnapshot } from '@/ui/usePageSnapshot';

interface Notice {
  text: string;
  error?: boolean;
}

/** The main button says what it does with an icon where one fits. */
const ACTION_ICON: Partial<Record<NextStepActionId, IconName>> = { apply: 'send', fill: 'fill', job: 'external', replies: 'mail', save: 'save' };

const focusOnMount = (element: HTMLElement | null) => element?.focus();

const NO_FORM = 'No application form found on this page.';
const SIDE_PANEL_FAILED = 'Couldn’t open the side panel. Try again.';

/**
 * A small inline editor for an application's company and role. It sends only those two fields through
 * `updateApplication`, so a newer edit to other fields on another page is kept.
 */
function FixDetailsForm({ applicationId, company: initialCompany, role: initialRole, onSaved, onCancel }: {
  applicationId: string;
  company: string;
  role: string;
  onSaved?: () => void;
  onCancel: () => void;
}) {
  const [company, setCompany] = useState(initialCompany);
  const [role, setRole] = useState(initialRole);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function save() {
    const nextCompany = company.trim();
    const nextRole = role.trim();
    if (!nextCompany || !nextRole) {
      setError(!nextCompany ? (nextRole ? 'Enter a company.' : 'Enter a company and a role.') : 'Enter a role.');
      return;
    }
    setError('');
    setSaving(true);
    launch('saving the job details', async () => {
      try {
        await updateApplication(applicationId, { company: nextCompany, title: nextRole });
        onSaved?.();
      } catch (cause) {
        console.error('izipply: could not save the job details:', cause);
        setError('Couldn’t save the details. Try again.');
      } finally {
        setSaving(false);
      }
    });
  }

  return (
    <div className="fix-form">
      <label className="field">
        <span>Company</span>
        <input type="text" value={company} onChange={(event) => setCompany(event.target.value)} />
      </label>
      <label className="field">
        <span>Role</span>
        <input type="text" value={role} onChange={(event) => setRole(event.target.value)} />
      </label>
      {error && <p className="fix-error" role="alert">{error}</p>}
      <div className="fix-actions">
        <button className="btn" type="button" disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button className="btn quiet" type="button" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export { FixDetailsForm };

export interface NextStepViewProps {
  mode?: 'popup' | 'sidepanel';
  snapshot: PageSnapshot;
  /** The side panel's active tab and window; the popup resolves its own. */
  tabId?: number | null;
  windowId?: number | null;
  /** The side panel's selected résumé variant, or null for the single saved résumé. */
  variantId?: string | null;
  /** Honest resume line for the side panel's variant picker; the popup checks the single saved résumé. */
  hasResume?: boolean;
  /** The jobs the side panel lists from a results page. */
  jobs?: JobsCount;
  /** Shows that list's headline instead of the posting LinkedIn has open beside it. */
  overview?: boolean;
  /** One line in the header instead of the state's headline and actions. */
  bar?: ReactNode;
  /** Where the picked job is open in that list. The step is drawn there instead of under the header. */
  into?: HTMLElement | null;
  /** Leads from a posting back to that list. `focus` when the owner picked the posting in the panel. */
  back?: { focus: boolean; onClick: () => void };
  /** What the owner already knows about the posting from an earlier one like it. */
  history?: string;
  /** Set when the posting comes from the list and the page shows another one: records it without the page. */
  record?: (status: Status) => Promise<unknown>;
  /** Extra quiet action beside the state's own, for the side panel. */
  extra?: { label: string; onClick: () => void };
  /** The first line of the menu, for what only the side panel offers on this page. */
  menuAction?: { label: string; onClick: () => void };
  /** What belongs to the same job, under its actions. */
  children?: ReactNode;
  /** Lets the side panel refetch its field rows after a fill or save from this view. */
  onFieldsChanged?: () => void;
}

/**
 * The one next-step view shared by the toolbar popup and the side panel: a header with the mark, the side
 * panel button and the menu, any problem outside the menu, and the state's headline, line, main action and
 * quiet alternatives.
 */
export function NextStepView({
  mode = 'popup', snapshot, tabId, windowId, variantId, hasResume, jobs, overview = false, bar, into, back, history, record, extra, menuAction, children, onFieldsChanged,
}: NextStepViewProps) {
  const sidePanelMode = mode === 'sidepanel';
  const data = useStore();
  const sync = useSyncStatus();
  const waiting = useWaitingNotifications();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [highlighter, setHighlighter] = useState<boolean>();
  const [highlighterBusy, setHighlighterBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hostWindowId, setHostWindowId] = useState<number | null>(windowId ?? null);
  const [fixOpen, setFixOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const focusFirstOnOpen = useRef(false);
  const seenKey = useRef<string | undefined>(undefined);

  const say = (text: string, error = false) => setNotice({ text, error });

  function closeMenu(focusTrigger = true) {
    setMenuOpen(false);
    if (focusTrigger) menuButtonRef.current?.focus();
  }

  const openTab = (url: string) => {
    launch('opening a tab', () => browser.tabs.create({ url }));
    if (!sidePanelMode) window.close();
  };
  const openDashboard = (hash = '') => openTab(browser.runtime.getURL(`/dashboard.html#${hash}`));

  async function send<T>(msg: unknown, frameId?: number): Promise<T | undefined> {
    let id: number | undefined;
    if (sidePanelMode) id = tabId ?? undefined;
    else {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      id = tab?.id;
    }
    if (id == null) return undefined;
    return sendToTab<T | undefined>(id, msg, frameId);
  }
  const sendTop = <T,>(msg: unknown) => send<T>(msg, 0);

  useEffect(() => {
    if (windowId !== undefined) {
      setHostWindowId(windowId ?? null);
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
  }, [windowId, sidePanelMode]);

  // Opening the popup or the side panel marks waiting mail as seen; new mail that arrives while either stays
  // open is marked seen too, so the badge never depends on the popup having been opened.
  useEffect(() => {
    const key = `${waiting.url}|${waiting.total}|${waiting.events.map((event) => event.id).join(',')}`;
    if (seenKey.current === key) return;
    seenKey.current = key;
    launch('clearing the notification badge', markAllSeen);
  }, [waiting]);

  useEffect(() => watchToolEnabled(
    TOOLS.linkedinHighlighter,
    (value) => setHighlighter(value),
    () => say('Couldn’t load the LinkedIn highlighter setting.', true),
  ), []);

  useEffect(() => {
    setFixOpen(false);
    setStatusOpen(false);
    setNotice(null);
  }, [snapshot.page?.job.urlKey, snapshot.unreachable]);

  function menuItems(): HTMLElement[] {
    if (!menuRef.current) return [];
    return [...menuRef.current.querySelectorAll<HTMLElement>('button, input, a[href], select')]
      .filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && !el.closest('[hidden]'));
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current?.contains(target) || menuButtonRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen || !focusFirstOnOpen.current) return;
    focusFirstOnOpen.current = false;
    const first = menuItems()[0];
    first?.focus();
  }, [menuOpen]);

  const apps = data?.applications ?? [];
  const page = snapshot.page;
  const context = page && !overview ? pageContext(page, snapshot.form) : undefined;
  const tracked = page && !overview
    ? data
      ? findApplication(apps, page.job) ?? apps.find((app) => app.id === page.existing?.id)
      : page.existing
    : undefined;
  const role = page?.job.title || tracked?.title || '';
  const company = page?.job.company || tracked?.company || '';
  const location = page?.job.location || tracked?.location || '';
  const hasForm = context?.hasForm ?? false;
  const isPosting = context?.posting ?? false;
  const enabled = data?.settings.enabled !== false;
  const enabledForResume = hasResume ?? !!data?.resume;
  const sentTodayCount = sentSince(apps, startOfDay());
  const streak = applicationStreak(apps);
  const target = data?.settings.dailyGoal ?? 0;
  const boardLink = sync ? serverLink(sync, '/board') : undefined;
  const repliesLink = sync ? serverLink(sync, '/') : undefined;
  const jobLink = sync && tracked && data ? serverJobLink(sync, tracked.id) : undefined;
  const locked = busy || opening;

  const step = nextStep({
    surface: mode,
    enabled,
    reachable: !snapshot.unreachable,
    loading: snapshot.loading && !overview,
    page: page || overview ? {
      posting: isPosting,
      searchList: overview || (context?.searchList ?? false),
      hasForm,
      fields: context?.fields,
      ready: context?.ready,
      answered: context?.answered,
      needed: context?.needed,
      role,
      company,
      location,
      easyApply: !overview && page?.easyApply === true,
      highlighterMismatch: page?.highlighterMismatch === true,
      highlighterCount: page?.highlighterCount ?? 0,
      jobs,
    } : null,
    tracked: tracked
      ? { ...tracked, role: tracked.title }
      : undefined,
    hasResume: enabledForResume,
    waitingCount: waiting.total,
    sentToday: sentTodayCount,
    now: Date.now(),
  });

  const canAct = !!page && !snapshot.unreachable;
  const canTrack = isPosting || hasForm;
  const canFill = hasForm && (context?.fields === undefined || context.fields > 0);
  const shownIds = new Set([
    ...(step.primary ? [step.primary.id] : []),
    ...step.alternatives.map((action) => action.id),
  ]);
  const menuSave = enabled && canAct && canTrack && !tracked && !locked && data != null && !shownIds.has('save');
  const menuMark = enabled && canAct && canTrack && !locked && data != null && !shownIds.has('apply');
  const goalParts: string[] = [];
  if (target > 0) goalParts.push(`${sentTodayCount} of ${target} sent today`);
  if (streak.days > 0) goalParts.push(streakText(streak));
  const goalLine = goalParts.join(', ');
  const syncState = sync ? syncPill(sync).state : undefined;
  const syncAlert = syncState === 'unreachable' || syncState === 'problem';
  const showOpenSidePanel = !sidePanelMode && canOpenSidePanel();
  const showToolbarSwitch = canConfigureSidePanel();

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = menuItems();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = current < 0 ? 0 : current;
    if (event.key === 'ArrowDown') next = (current + 1 + items.length) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    event.preventDefault();
    items[next]?.focus();
  }

  function onMenuButtonKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && menuOpen) {
      event.preventDefault();
      setMenuOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusFirstOnOpen.current = true;
      setMenuOpen(true);
    }
  }

  async function fill() {
    const msg = sidePanelMode ? { type: 'fill', variantId: variantId ?? null } : { type: 'fill' };
    setBusy(true);
    setNotice(null);
    try {
      const report = await send<FillReport>(msg);
      if (!report) say(NO_FORM);
      else {
        const extra = report.needsYou
          ? ` ${report.needsYou} required ${report.needsYou === 1 ? 'one needs' : 'ones need'} you.`
          : '';
        say(`Filled ${report.filled} ${report.filled === 1 ? 'field' : 'fields'}.${extra}`);
      }
    } catch {
      say(`${NO_FORM} If you just installed izipply, reload the page.`, true);
    } finally {
      setBusy(false);
      snapshot.reload();
      onFieldsChanged?.();
    }
  }

  function changeStatus(jobId: string, status: Status) {
    setNotice(null);
    launch('changing the status', async () => {
      try {
        await updateApplication(jobId, { status });
        setStatusOpen(false);
      } catch (error) {
        console.error('izipply: could not change the status:', error);
        say('Couldn’t change the status. Try again.', true);
      }
    });
  }

  async function act(type: 'mark-applied' | 'save-job', done: string) {
    setNotice(null);
    try {
      const reply = await (record ? record(type === 'save-job' ? 'saved' : 'applied') : sendTop({ type }));
      if (reply === false) return say('This page is on your own computer, so izipply doesn’t track it as a job.', true);
      say(done);
      snapshot.reload();
      onFieldsChanged?.();
    } catch {
      say(record ? 'Couldn’t save the job. Try again.' : 'Couldn’t read this page. Reload it and try again.', true);
    }
  }

  async function openPanel() {
    setOpening(true);
    setNotice(null);
    try {
      const opened = await sendTop<boolean>({ type: 'open-panel' });
      if (opened !== true) throw new Error('The page didn’t open the panel.');
      if (!sidePanelMode) window.close();
    } catch {
      say('Couldn’t open the panel here. Reload this page and try again.', true);
    } finally {
      setOpening(false);
    }
  }

  /** Calls Chrome's side panel API straight from the click, while the browser still counts the user gesture. */
  function openInSidePanel() {
    setNotice(null);
    const win = hostWindowId;
    if (win == null) {
      say(SIDE_PANEL_FAILED, true);
      return;
    }
    launch('opening the side panel', () => openSidePanel(win).then((opened) => {
      if (opened && !sidePanelMode) window.close();
    }).catch((error: unknown) => {
      console.error('izipply: couldn’t open the side panel:', error);
      say(SIDE_PANEL_FAILED, true);
    }));
  }

  async function toggleEnabled(on: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      await updateSettings({ enabled: on });
      say(on ? 'izipply is on.' : 'izipply is off. Your saved data is kept.');
    } catch {
      say('Could not save the switch. Try again.', true);
    } finally {
      setBusy(false);
    }
  }

  async function toggleHighlighter(on: boolean) {
    setHighlighterBusy(true);
    setNotice(null);
    try {
      await setToolEnabled(TOOLS.linkedinHighlighter, on);
    } catch {
      say('Couldn’t save the highlighter setting. Try again.', true);
    } finally {
      setHighlighterBusy(false);
    }
  }

  async function setToolbarOpens(on: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      await updateSettings({ toolbarOpens: on ? 'sidepanel' : 'popup' });
    } catch {
      say('Couldn’t save the toolbar setting. Try again.', true);
    } finally {
      setBusy(false);
    }
  }

  function run(id: string) {
    switch (id) {
      case 'turn': launch('switching izipply', () => toggleEnabled(true)); break;
      case 'board': openTab(boardLink ?? browser.runtime.getURL('/dashboard.html#')); break;
      case 'job': openTab(jobLink ?? browser.runtime.getURL('/dashboard.html#')); break;
      case 'fill': launch('filling the form', fill); break;
      case 'details': openDashboard('profile'); break;
      case 'apply': launch('marking the job applied', () => act('mark-applied', 'Marked as applied.')); break;
      case 'save': launch('saving the job', () => act('save-job', 'Saved for later.')); break;
      case 'replies': openTab(repliesLink ?? browser.runtime.getURL('/dashboard.html#')); break;
      case 'fix': setFixOpen(!fixOpen); setStatusOpen(false); break;
      case 'status': setStatusOpen(!statusOpen); setFixOpen(false); break;
      case 'review':
        if (sidePanelMode) break;
        if (canOpenSidePanel()) openInSidePanel();
        else launch('opening the panel', openPanel);
        break;
    }
  }

  function actionDisabled(id: string) {
    if (id === 'board' || id === 'job' || id === 'replies' || id === 'details' || id === 'turn') return false;
    if (locked) return true;
    if (id === 'apply' || id === 'save') return !enabled || !canTrack;
    return !canAct;
  }

  function menuButton(label: string, onClick: () => void, disabled = false) {
    return (
      <button className="btn quiet next-menu-item" type="button" disabled={disabled} onClick={onClick}>
        {label}
      </button>
    );
  }

  function switchRow(label: string, checked: boolean, disabled: boolean, onChange: (on: boolean) => void) {
    return (
      <label className="next-menu-row">
        <span>{label}</span>
        <span className="next-switch">
          <input
            type="checkbox"
            role="switch"
            aria-label={label}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
          />
        </span>
      </label>
    );
  }

  const primaryLabel = step.primary?.id === 'fill' && busy ? 'Filling…' : step.primary?.label;
  const primaryIcon = step.primary && ACTION_ICON[step.primary.id];
  // Another role at the company, or a job of the same name, says more about a posting than that it is new.
  const past = step.status?.status === 'new' ? history : undefined;
  const menuTitle = boardLink ? 'Open jobs board' : 'Open dashboard';

  // Inside the list the panel's jobs are the page's main content, not this one.
  const Content = into ? 'div' : 'main';
  const body = (
    <>
      <Content className="next-content">
        <div className="next-body" aria-live="polite">
          {(step.status || back) && (
            <div className="next-top">
              {step.status && (
                <p className="next-status" data-tone={past ? 'past' : step.status.status}>
                  <span className="dot" aria-hidden="true" />
                  <span>{past ?? step.status.line}</span>
                </p>
              )}
              {back && (
                <button type="button" className="btn quiet next-back" ref={back.focus ? focusOnMount : undefined} onClick={back.onClick}>
                  Back to list
                  <Icon name="chevron" size={16} />
                </button>
              )}
            </div>
          )}
          <h1 className="next-say">{step.headline}</h1>
          {step.job && (step.job.company || step.job.location) && (
            <p className="next-job">
              {step.job.company && <b>{step.job.company}</b>}
              {step.job.location && <span><Icon name="place" size={15} />{step.job.location}</span>}
            </p>
          )}
          {step.job?.role && <p className="next-role">{step.job.role}</p>}
          {step.detail && <p className="next-sub">{step.detail}</p>}
          {(step.primary || step.alternatives.length > 0 || extra) && (
            <div className="next-actions">
              {step.primary && (
                <button
                  className={step.primary.quiet ? 'btn next-primary' : 'btn primary next-primary'}
                  type="button"
                  disabled={actionDisabled(step.primary.id)}
                  onClick={() => run(step.primary!.id)}
                >
                  {primaryIcon && <Icon name={primaryIcon} size={18} />}
                  {primaryLabel}
                </button>
              )}
              {(step.alternatives.length > 0 || extra) && (
                <div className="next-alts">
                  {step.alternatives.map((action) => (
                    <button
                      key={action.id}
                      className="btn quiet next-alt"
                      type="button"
                      disabled={actionDisabled(action.id)}
                      aria-expanded={action.id === 'status' ? statusOpen : action.id === 'fix' ? fixOpen : undefined}
                      onClick={() => run(action.id)}
                    >
                      {action.label}
                      {action.id === 'status' && <Icon name="chevron" size={14} />}
                    </button>
                  ))}
                  {extra && <button className="btn quiet next-alt" type="button" onClick={extra.onClick}>{extra.label}</button>}
                </div>
              )}
            </div>
          )}
          {statusOpen && tracked && (
            <div className="next-status-edit">
              <label>
                <span>Status</span>
                <span className="status-select" style={{ '--s': statusColor(tracked.status) } as CSSProperties}>
                  <select
                    aria-label="Status"
                    value={tracked.status}
                    onChange={(event) => changeStatus(tracked.id, event.target.value as Status)}
                  >
                    {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
                  </select>
                </span>
              </label>
            </div>
          )}
          {fixOpen && tracked && (
            <FixDetailsForm
              key={tracked.id}
              applicationId={tracked.id}
              company={tracked.company || company}
              role={tracked.title || role}
              onCancel={() => setFixOpen(false)}
              onSaved={() => {
                setFixOpen(false);
                say('Details saved.');
                snapshot.reload();
                onFieldsChanged?.();
              }}
            />
          )}
          {notice && (
            <p className="next-notice" role={notice.error ? 'alert' : 'status'}>
              {notice.text}
            </p>
          )}
        </div>
      </Content>
      {children}
    </>
  );

  return (
    <div className="next-step" data-state={step.state}>
      <header className="next-head">
        <span className="next-mark">
          {bar ? <Mark /> : <Lockup />}
          <span className="sr-only">izipply</span>
        </span>
        {bar}
        <div className="next-head-actions">
          {showOpenSidePanel && (
            <button
              type="button"
              className="next-icon-btn"
              aria-label="Open in side panel"
              title="Open in side panel"
              onClick={openInSidePanel}
            >
              <Icon name="panel" size={17} />
            </button>
          )}
          <div className="next-menu-wrap">
              <button
                ref={menuButtonRef}
                type="button"
                className="next-icon-btn"
                aria-label="Menu"
                title="Menu"
                aria-expanded={menuOpen}
                aria-controls="next-menu"
                onClick={() => {
                  focusFirstOnOpen.current = true;
                  setMenuOpen((open) => !open);
                }}
                onKeyDown={onMenuButtonKeyDown}
              >
                <Icon name="menu" size={17} />
              </button>
          </div>
        </div>
      </header>
      {menuOpen && (
                  <div
                    id="next-menu"
                    className="next-menu"
                    ref={menuRef}
                    role="group"
                    aria-label="Menu"
                    onKeyDown={onMenuKeyDown}
                  >
                    {menuAction && menuButton(menuAction.label, () => {
                      closeMenu();
                      menuAction.onClick();
                    })}
                    {switchRow(
                      'Fill and track on all sites',
                      data?.settings.enabled ?? true,
                      !data || busy,
                      (on) => launch('switching izipply', () => toggleEnabled(on)),
                    )}
                    {switchRow(
                      'LinkedIn highlighter',
                      highlighter ?? false,
                      highlighter === undefined || highlighterBusy,
                      (on) => launch('changing the LinkedIn highlighter', () => toggleHighlighter(on)),
                    )}
                    {menuButton('Open field panel on the page', () => {
                      closeMenu();
                      launch('opening the panel', openPanel);
                    }, !canAct || !data || locked)}
                    {canAct && hasForm && menuButton('Fill this form', () => {
                      closeMenu();
                      launch('filling the form', fill);
                    }, !canFill || !enabled || locked)}
                    {menuSave && menuButton('Save for later', () => {
                      closeMenu();
                      launch('saving the job', () => act('save-job', 'Saved for later.'));
                    })}
                    {menuMark && menuButton('Mark as applied', () => {
                      closeMenu();
                      launch('marking the job applied', () => act('mark-applied', 'Marked as applied.'));
                    })}
                    <hr className="next-menu-sep" />
                    {menuButton(menuTitle, () => {
                      closeMenu();
                      openTab(boardLink ?? browser.runtime.getURL('/dashboard.html#'));
                    })}
                    {menuButton('Edit profile', () => {
                      closeMenu();
                      openDashboard('profile');
                    })}
                    {menuButton('What’s new', () => openTab(`${REPO}/releases`))}
                    {menuButton('Report a problem', () => openTab(`${REPO}/issues`))}
                    {sync && (
                      <div className="next-menu-row next-menu-sync">
                        <span>Sync</span>
                        <SyncPill status={sync} onClick={() => {
                          closeMenu();
                          openDashboard('settings');
                        }} />
                      </div>
                    )}
                    {goalLine && <p className="next-menu-line">{goalLine}</p>}
                    {showToolbarSwitch && switchRow(
                      'Open the side panel from the toolbar',
                      data?.settings.toolbarOpens === 'sidepanel',
                      !data || busy,
                      (on) => launch('saving the toolbar setting', () => setToolbarOpens(on)),
                    )}
                  </div>
      )}

      {syncAlert && sync && (
        <div className="next-alert-row" role="status">
          <SyncPill status={sync} onClick={() => openDashboard('settings')} />
        </div>
      )}
      {highlighter && page?.highlighterMismatch && (
        <p className="next-alert" role="status">{HIGHLIGHTER_MISMATCH}</p>
      )}

      {!bar && (into ? createPortal(body, into) : body)}
    </div>
  );
}
