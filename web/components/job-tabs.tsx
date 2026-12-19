'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { JOB_TABS, jobTabForSection, jobTabHref } from '@/lib/job-tabs';
import type { JobTabId } from '@/lib/job-tabs';
import { cn } from '@/lib/cn';
import styles from './job-detail.module.css';

export interface JobTabPanel {
  id: JobTabId;
  content: ReactNode;
}

/** Link tabs for the job page, with old section anchors still opening and scrolling to their section. */
export function JobTabs({ jobId, initialTab, query = '', panels }: {
  jobId: string;
  initialTab: JobTabId;
  /** The page's current query string, so switching tabs keeps a saved timeline search. */
  query?: string;
  panels: JobTabPanel[];
}) {
  const [active, setActive] = useState(initialTab);
  const [currentQuery, setCurrentQuery] = useState(query);
  const [hash, setHash] = useState('');

  useEffect(() => {
    setCurrentQuery(query);
  }, [query]);

  useEffect(() => {
    const syncQuery = () => setCurrentQuery(window.location.search);
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    window.addEventListener('jobfill:list-view', syncQuery);
    return () => {
      window.removeEventListener('popstate', syncQuery);
      window.removeEventListener('jobfill:list-view', syncQuery);
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      const section = window.location.hash.slice(1);
      setHash(section);
      setActive(jobTabForSection(section) ?? initialTab);
    };
    sync();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, [initialTab]);

  useEffect(() => {
    if (!hash || jobTabForSection(hash) !== active) return;
    document.getElementById(hash)?.scrollIntoView?.({ block: 'start' });
  }, [active, hash]);

  return (
    <>
      <nav className={cn('settings-tabs', styles.tabs)} aria-label="Job sections">
        {JOB_TABS.map((tab) => (
          <Link
            key={tab.id}
            id={`job-tab-${tab.id}`}
            href={jobTabHref(jobId, tab.id, currentQuery)}
            className="settings-tab"
            aria-current={active === tab.id ? 'page' : undefined}
            aria-controls={`job-panel-${tab.id}`}
            onNavigate={() => {
              setHash('');
              setActive(tab.id);
            }}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {JOB_TABS.map((tab) => {
        const panel = panels.find((candidate) => candidate.id === tab.id);
        if (!panel) return null;
        return (
          <div
            key={tab.id}
            id={`job-panel-${tab.id}`}
            className="settings-panel"
            role="region"
            aria-labelledby={`job-tab-${tab.id}`}
            hidden={active !== tab.id}
          >
            {panel.content}
          </div>
        );
      })}
    </>
  );
}
