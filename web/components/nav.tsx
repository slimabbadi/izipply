'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Lockup } from '@shared-ui/brand';
import { Calendar, ChartColumn, FileCheck2, Inbox, PanelLeft, Plus, Settings, Workflow, SquareKanban, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  NAV_ADD_JOB, NAV_ANALYTICS, NAV_CALENDAR, NAV_DESK, NAV_DESK_V2, NAV_GROUP_DAILY, NAV_GROUP_REVIEW, NAV_GROUP_WORKSPACE, NAV_HOME, NAV_JOBS,
  NAV_SETTINGS, NAV_TRASH,
} from '@shared/vocab';
import { SIDEBAR_COOKIE } from '@/lib/sidebar';
import { useShortcut } from './shortcut';

/**
 * `desk` shows the Scout page, which only a server that knows a Scout address has. `rail` starts the sidebar as icons
 * only: the server reads it from the cookie, so the page never draws wide first and then jumps.
 */
export function Nav({ waiting, desk = false, rail: startsAsRail = false, children }: {
  waiting: number; desk?: boolean; rail?: boolean; children?: React.ReactNode;
}) {
  const [rail, setRail] = useState(startsAsRail);
  const toggle = useCallback(() => {
    setRail(!rail);
    document.cookie = `${SIDEBAR_COOKIE}=${rail ? 'wide' : 'rail'}; path=/; max-age=31536000; samesite=lax`;
  }, [rail]);
  useShortcut('mod+b', toggle);
  const path = usePathname();
  // The clicked link stays marked until the new pathname arrives; clicks are never blocked or deferred.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [path]);
  const begin = (href: string) => {
    if (href !== path) setPending(href);
  };
  const groups = [
    {
      label: NAV_GROUP_DAILY,
      links: [
        { href: '/', label: NAV_HOME, icon: Inbox, on: path === '/', count: waiting },
        { href: '/board', label: NAV_JOBS, icon: SquareKanban, on: path.startsWith('/board') || (path.startsWith('/jobs') && path !== '/jobs/new') },
        { href: '/calendar', label: NAV_CALENDAR, icon: Calendar, on: path.startsWith('/calendar') },
        { href: '/jobs/new', label: NAV_ADD_JOB, icon: Plus, on: path === '/jobs/new' },
      ],
    },
    {
      label: NAV_GROUP_REVIEW,
      links: [
        ...(desk ? [
          { href: '/desk', label: NAV_DESK, icon: FileCheck2, on: path === '/desk' },
          { href: '/desk/v2', label: NAV_DESK_V2, icon: Workflow, on: path === '/desk/v2' },
        ] : []),
        { href: '/analytics', label: NAV_ANALYTICS, icon: ChartColumn, on: path.startsWith('/analytics') },
      ],
    },
    { label: NAV_GROUP_WORKSPACE, links: [{ href: '/settings', label: NAV_SETTINGS, icon: Settings, on: path === '/settings' }] },
  ] satisfies { label: string; links: { href: string; label: string; icon: LucideIcon; on: boolean; count?: number }[] }[];
  return (
    <header className="sidebar border-r-0" data-rail={rail || undefined}>
      <span className="nav-progress" data-pending={pending !== null || undefined} aria-hidden="true" />
      <div className="sidebar-head">
        <Link href="/" className="wordmark" aria-label="izipply" data-pending={pending === '/' || undefined} onNavigate={() => begin('/')}>
          <Lockup />
        </Link>
        <button
          type="button"
          className="sidebar-toggle"
          aria-label="Sidebar labels"
          aria-expanded={!rail}
          aria-keyshortcuts="Control+B Meta+B"
          title={rail ? 'Show sidebar labels (Ctrl+B)' : 'Show only icons (Ctrl+B)'}
          onClick={toggle}
        >
          <PanelLeft className="icon" size={16} aria-hidden />
        </button>
      </div>
      <nav aria-label="Main">
        {groups.map((group) => (
          <div key={group.label} className="nav-group" role="group" aria-label={group.label}>
            <p className="nav-label" aria-hidden="true">{group.label}</p>
            {group.links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={l.on ? 'page' : undefined}
                title={rail ? l.label : undefined}
                data-pending={pending === l.href || undefined}
                onNavigate={() => begin(l.href)}
              >
                <l.icon className="icon" size={16} aria-hidden />
                <span>{l.label}</span>
                {'count' in l && l.count ? <span className="badge" aria-label={`${l.count} waiting`}>{l.count}</span> : null}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <Link
          href="/trash"
          className="sidebar-trash"
          aria-current={path === '/trash' ? 'page' : undefined}
          title={rail ? NAV_TRASH : undefined}
          data-pending={pending === '/trash' || undefined}
          onNavigate={() => begin('/trash')}
        >
          <Trash2 className="icon" size={16} aria-hidden />
          <span>{NAV_TRASH}</span>
        </Link>
        {children}
      </div>
    </header>
  );
}
