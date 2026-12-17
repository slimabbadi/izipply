import { lazy, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { sendToExtension } from '@/lib/messaging';
import { ONBOARDING_DISMISSED_KEY } from '@/lib/onboarding';
import { Lockup } from '@/ui/brand';
import { Icon } from '@/ui/icons';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { Skeleton } from '@/ui/Skeleton';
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
import { Welcome } from './Welcome';
import { useBackupExport } from './useBackupExport';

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

/** The install page has no place in the sidebar: it is shown alone, once, and every choice on it leads to the profile. */
const isWelcome = () => location.hash === '#welcome';

function pageFromHash(): PageId {
  const id = location.hash.slice(1);
  return PAGES.some((p) => p.id === id) ? (id as PageId) : 'applications';
}

export function PageLoading({ title }: { title: string }) {
  return (
    <>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
        </div>
      </header>
      <div className="page-loading" aria-busy="true">
        <p className="sr-only" role="status">Loading…</p>
        <section className="panel" aria-hidden="true">
          <Skeleton width={172} height={17} />
          <div className="skeleton-stack">
            <Skeleton width="82%" />
            <Skeleton width="58%" />
          </div>
          <Skeleton width={132} height={36} />
        </section>
        <div className="grid" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <section key={i} className="panel">
              <Skeleton width={i === 1 ? 140 : 118} height={15} />
              <div className="skeleton-stack">
                <Skeleton width="76%" height={12} />
                <Skeleton width="54%" height={12} />
              </div>
            </section>
          ))}
        </div>
        <section className="panel" aria-hidden="true">
          <Skeleton width={148} height={15} />
          <div className="skeleton-stack">
            <Skeleton width="88%" height={12} />
            <Skeleton width="64%" height={12} />
          </div>
        </section>
      </div>
    </>
  );
}



export function App() {
  const data = useStore();
  const sync = useSyncStatus();
  const backup = useBackupExport();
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
    browser.storage.local.get(ONBOARDING_DISMISSED_KEY).then(
      (stored) => { if (alive) setChecklistDismissed(stored[ONBOARDING_DISMISSED_KEY] === true); },
      (error: unknown) => {
        console.error('izipply: checklist read:', error);
        if (alive) setChecklistDismissed(false);
      },
    );
    const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !(ONBOARDING_DISMISSED_KEY in changes)) return;
      setChecklistDismissed(changes[ONBOARDING_DISMISSED_KEY]?.newValue === true);
    };
    browser.storage.onChanged.addListener(listener);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(listener);
    };
  }, []);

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

  if (!data || checklistDismissed === null) return null;
  if (welcome) return <Welcome />;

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
      </main>
    </div>
  );
}
