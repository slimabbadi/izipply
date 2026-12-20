'use client';

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { JOB_TABS, jobTabForSection, jobTabHref, parseJobTab } from '@/lib/job-tabs';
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
    const syncHash = () => {
      const section = window.location.hash.slice(1);
      setHash(section);
      setActive(jobTabForSection(section) ?? initialTab);
    };
    const syncUrl = () => {
      const section = window.location.hash.slice(1);
      const queryTab = parseJobTab(new URLSearchParams(window.location.search).get('tab') ?? undefined);
      setHash(section);
      setActive(jobTabForSection(section) ?? queryTab ?? initialTab);
    };
    syncHash();
    window.addEventListener('hashchange', syncUrl);
    window.addEventListener('popstate', syncUrl);
    return () => {
      window.removeEventListener('hashchange', syncUrl);
      window.removeEventListener('popstate', syncUrl);
    };
  }, [initialTab]);

  useEffect(() => {
    if (!hash || jobTabForSection(hash) !== active) return;
    document.getElementById(hash)?.scrollIntoView?.({ block: 'start' });
  }, [active, hash]);

  // Every panel is already in the DOM, so switching tabs only updates the address and visibility.
  // Modified clicks still follow the anchor so opening a tab in a new tab keeps working.
  const openTab = (event: ReactMouseEvent<HTMLAnchorElement>, tab: JobTabId, href: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, '', href);
    setCurrentQuery(window.location.search);
    setHash('');
    setActive(tab);
  };

  return (
    <>
      <nav className={cn('settings-tabs', styles.tabs)} aria-label="Job sections">
        {JOB_TABS.map((tab) => {
          const href = jobTabHref(jobId, tab.id, currentQuery);
          return (
            <a
              key={tab.id}
              id={`job-tab-${tab.id}`}
              href={href}
              className="settings-tab"
              aria-current={active === tab.id ? 'page' : undefined}
              aria-controls={`job-panel-${tab.id}`}
              onClick={(event) => openTab(event, tab.id, href)}
            >
              {tab.label}
            </a>
          );
        })}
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
