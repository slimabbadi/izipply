import { lazy, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { sendToExtension } from '@/lib/messaging';
import { ONBOARDING_DISMISSED_KEY } from '@/lib/onboarding';
import { Lockup } from '@/ui/brand';
import { Icon } from '@/ui/icons';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { Skeleton } from '@/ui/Skeleton';
import { useConsent } from '@/ui/useConsent';
import { useStore } from '@/ui/useStore';
import { useSyncStatus } from '@/ui/useSyncStatus';
import { SyncPill } from '@/ui/SyncPill';
import { isStale } from '@/lib/dates';
import { launch } from '@/lib/tasks';
import {
  NAV_ANSWERS, NAV_GROUP_DAILY, NAV_GROUP_TOOLS, NAV_JOBS, NAV_PROFILE, NAV_SETTINGS, NAV_TOOLS,
} from '@/lib/vocab';
import { sectionShortcutIndex } from '@/lib/keyboard';
import { isTyping } from '@/ui/useSelection';
import { Applications } from './Applications';
import { GettingStarted } from './GettingStarted';
import { useBackupExport } from './useBackupExport';

const Welcome = lazy(() => import('./Welcome').then((module) => ({ default: module.Welcome })));
const ProfilePage = lazy(() => import('./ProfilePage').then((module) => ({ default: module.ProfilePage })));
const AnswersPage = lazy(() => import('./AnswersPage').then((module) => ({ default: module.AnswersPage })));
const ToolsPage = lazy(() => import('./ToolsPage').then((module) => ({ default: module.ToolsPage })));
const SettingsPage = lazy(() => import('./SettingsPage').then((module) => ({ default: module.SettingsPage })));

const PAGES = [
  { id: 'applications', label: NAV_JOBS, icon: 'board', group: 'daily' },
  { id: 'profile', label: NAV_PROFILE, icon: 'user', group: 'daily' },
  { id: 'answers', label: NAV_ANSWERS, icon: 'answers', group: 'daily' },
  { id: 'tools', label: NAV_TOOLS, icon: 'tools', group: 'tools' },
  { id: 'settings', label: NAV_SETTINGS, icon: 'settings', group: 'tools' },
] as const;
type PageId = (typeof PAGES)[number]['id'];

const GROUPS = [
  { id: 'daily', label: NAV_GROUP_DAILY },
  { id: 'tools', label: NAV_GROUP_TOOLS },
] as const;

/** The install page has no place in the sidebar: it is shown alone until the owner agrees, and both choices on it lead to the profile. */
const isWelcome = () => location.hash === '#welcome';

function pageFromHash(): PageId {
  const id = location.hash.slice(1);
  return PAGES.some((p) => p.id === id) ? (id as PageId) : 'applications';
}

function LoadingPanel(key: number | undefined, head: number, headHeight: number, line1: string, line2: string, lineHeight?: number, action?: number) {
  return (
    <section key={key} className="panel">
      <Skeleton width={head} height={headHeight} />
      <div className="skeleton-stack">
        <Skeleton width={line1} height={lineHeight} />
        <Skeleton width={line2} height={lineHeight} />
      </div>
      {action && <Skeleton width={action} height={36} />}
    </section>
  );
}

export function PageLoading({ title }: { title: string }) {
  return (
    <>
      <header className="page-head">
        <h1>{title}</h1>
      </header>
      <div className="page-loading" aria-busy="true">
        <p className="sr-only" role="status">Loading…</p>
        {LoadingPanel(undefined, 172, 17, '82%', '58%', undefined, 132)}
        <div className="grid">
          {[0, 1, 2].map((i) => LoadingPanel(i, i === 1 ? 140 : 118, 15, '76%', '54%', 12))}
        </div>
        {LoadingPanel(undefined, 148, 15, '88%', '64%', 12)}
      </div>
    </>
  );
}



export function App() {
  const data = useStore();
  const sync = useSyncStatus();
  const backup = useBackupExport();
  const agreed = useConsent();
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [welcome, setWelcome] = useState(isWelcome);
  const [checklistDismissed, setChecklistDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    const onHash = () => {
      setPage(pageFromHash());
      setWelcome(isWelcome());
    };
    launch('starting sync', () => sendToExtension({ type: 'sync-open' }));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let alive = true;
    const update = (value: unknown) => { if (alive) setChecklistDismissed(value === true); };
    browser.storage.local.get(ONBOARDING_DISMISSED_KEY).then(
      (stored) => update(stored[ONBOARDING_DISMISSED_KEY]),
      (error: unknown) => {
        console.error('izipply: checklist read:', error);
        update(false);
      },
    );
    const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const change = changes[ONBOARDING_DISMISSED_KEY];
      if (area === 'local' && change) update(change.newValue);
    };
    browser.storage.onChanged.addListener(listener);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(listener);
    };
  }, []);

  // Every address shows the welcome page until the owner agrees. The address follows once, so agreeing doesn't leave the
  // page while a server is being connected. Only once: the welcome page's own move to the profile can arrive before the
  // stored answer does, and must not be taken back.
  useEffect(() => {
    if (agreed === false) location.replace('#welcome');
  }, [agreed]);

  useEffect(() => {
    document.title = welcome ? 'Welcome – izipply' : `${PAGES.find((p) => p.id === page)?.label} – izipply`;
  }, [page, welcome]);

  // Alt+Shift+1…5 jumps between sections and leaves focus on the current section's link.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const index = sectionShortcutIndex(event);
      if (index === null) return;
      if (isTyping(event.target, event.isComposing)) return;
      event.preventDefault();
      const target = PAGES[index]!;
      location.hash = target.id;
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.sidebar a[href="#${target.id}"]`)?.focus());
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  if (!data || checklistDismissed === null || agreed === null) return null;
  if (welcome || !agreed) return <LazyBoundary fallback={null}><Welcome /></LazyBoundary>;

  const counts: Partial<Record<PageId, number>> = {
    applications: data.applications.length,
    answers: data.answers.length,
  };
  const backupDue = data.applications.length > 0 && isStale(data.settings.lastBackupAt);

  return (
    <div className="shell">
      <header className="sidebar ext-sidebar">
        <div className="wordmark">
          <Lockup />
          <span className="sr-only">izipply</span>
        </div>
        <nav aria-label="Sections">
          {GROUPS.map((group) => (
            <div key={group.id} className="nav-group" role="group" aria-label={group.label}>
              <p className="nav-label" aria-hidden="true">{group.label}</p>
              {PAGES.map((p, index) => p.group === group.id ? (
                <a
                  key={p.id}
                  href={`#${p.id}`}
                  aria-current={page === p.id ? 'page' : undefined}
                  title={`Alt+Shift+${index + 1}`}
                  aria-keyshortcuts={`Alt+Shift+${index + 1}`}
                >
                  <Icon name={p.icon} />
                  <span>{p.label}</span>
                  {counts[p.id] ? <span className="count">{counts[p.id]}</span> : null}
                </a>
              ) : null)}
            </div>
          ))}
        </nav>
        {sync && (
          <div className="sidebar-status">
            <SyncPill status={sync} href="#settings" />
          </div>
        )}
        <p className="sidebar-note small">Works locally with optional job sync. Alt+Shift+1–5 switches sections.</p>
      </header>
      <main className="main">
        <div className="main-inner">
          {page !== 'settings' && (
            <GettingStarted data={data} dismissed={checklistDismissed} onDismissed={setChecklistDismissed} />
          )}
          {backupDue && page !== 'settings' && (
            <div className="notice" role="status">
              <p>
                {data.settings.lastBackupAt
                  ? 'Your last backup is more than a week old.'
                  : 'You haven’t backed up yet.'}{' '}
                Uninstalling izipply deletes your local data.
              </p>
              <button className="btn" type="button" onClick={backup.run}>
                Export backup
              </button>
              {backup.message && <p className="form-message" role="status">{backup.message}</p>}
            </div>
          )}
          {page === 'applications' && <Applications data={data} sync={sync} />}
          {page === 'profile' && (
            <LazyBoundary key="profile" fallback={<PageLoading title={NAV_PROFILE} />}>
              <ProfilePage data={data} />
            </LazyBoundary>
          )}
          {page === 'answers' && (
            <LazyBoundary key="answers" fallback={<PageLoading title={NAV_ANSWERS} />}>
              <AnswersPage answers={data.answers} />
            </LazyBoundary>
          )}
          {page === 'tools' && (
            <LazyBoundary key="tools" fallback={<PageLoading title={NAV_TOOLS} />}>
              <ToolsPage />
            </LazyBoundary>
          )}
          {page === 'settings' && (
            <LazyBoundary key="settings" fallback={<PageLoading title={NAV_SETTINGS} />}>
              <SettingsPage data={data} />
            </LazyBoundary>
          )}
        </div>
      </main>
    </div>
  );
}
