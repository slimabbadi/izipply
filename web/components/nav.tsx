'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Lockup } from '@shared-ui/brand';
import { Icon } from '@shared-ui/icons';
import {
  NAV_ADD_JOB, NAV_ANALYTICS, NAV_CALENDAR, NAV_GROUP_DAILY, NAV_GROUP_REVIEW, NAV_GROUP_WORKSPACE, NAV_JOBS, NAV_SETTINGS,
  NAV_TODAY, NAV_TRASH,
} from '@shared/vocab';

export function Nav({ waiting, children }: { waiting: number; children?: React.ReactNode }) {
  const path = usePathname();
  const groups = [
    {
      label: NAV_GROUP_DAILY,
      links: [
        { href: '/', label: NAV_TODAY, icon: 'today', on: path === '/', count: waiting },
        { href: '/board', label: NAV_JOBS, icon: 'board', on: path.startsWith('/board') || (path.startsWith('/jobs') && path !== '/jobs/new') },
        { href: '/calendar', label: NAV_CALENDAR, icon: 'calendar', on: path.startsWith('/calendar') },
        { href: '/jobs/new', label: NAV_ADD_JOB, icon: 'plus', on: path === '/jobs/new' },
      ],
    },
    { label: NAV_GROUP_REVIEW, links: [{ href: '/analytics', label: NAV_ANALYTICS, icon: 'analytics', on: path.startsWith('/analytics') }] },
    { label: NAV_GROUP_WORKSPACE, links: [{ href: '/settings', label: NAV_SETTINGS, icon: 'settings', on: path === '/settings' }] },
  ] as const;
  return (
    <header className="sidebar">
      <Link href="/" className="wordmark" aria-label="izipply">
        <Lockup />
      </Link>
      <nav aria-label="Main">
        {groups.map((group) => (
          <div key={group.label} className="nav-group" role="group" aria-label={group.label}>
            <p className="nav-label" aria-hidden="true">{group.label}</p>
            {group.links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={l.on ? 'page' : undefined}>
                <Icon name={l.icon} />
                <span>{l.label}</span>
                {'count' in l && l.count ? <span className="badge" aria-label={`${l.count} to check`}>{l.count}</span> : null}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <Link href="/trash" className="sidebar-trash" aria-current={path === '/trash' ? 'page' : undefined}>
          <Icon name="trash" />
          <span>{NAV_TRASH}</span>
        </Link>
        {children}
      </div>
    </header>
  );
}
