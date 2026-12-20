'use client';

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { SETTINGS_TABS, parseSettingsTab, settingsTabForSection, settingsTabHref } from '@/lib/settings-tabs';
import type { SettingsTabId } from '@/lib/settings-tabs';

export interface SettingsPanel {
  id: SettingsTabId;
  content: ReactNode;
}

/** Link tabs for Settings, with the old section anchors still opening their tab. */
export function SettingsTabs({ initialTab, panels }: { initialTab: SettingsTabId; panels: SettingsPanel[] }) {
  const [active, setActive] = useState(initialTab);

  useEffect(() => {
    const syncHash = () => {
      const section = window.location.hash.slice(1);
      setActive(settingsTabForSection(section) ?? initialTab);
    };
    const syncUrl = () => {
      const section = window.location.hash.slice(1);
      const queryTab = parseSettingsTab(new URLSearchParams(window.location.search).get('tab') ?? undefined);
      setActive(settingsTabForSection(section) ?? queryTab ?? initialTab);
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
    const section = window.location.hash.slice(1);
    if (!section || settingsTabForSection(section) !== active) return;
    document.getElementById(section)?.scrollIntoView?.({ block: 'start' });
  }, [active]);

  // Every panel is already in the DOM, so switching tabs only updates the address and visibility.
  // Modified clicks still follow the anchor so opening a tab in a new tab keeps working.
  const openTab = (event: ReactMouseEvent<HTMLAnchorElement>, tab: SettingsTabId, href: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, '', href);
    setActive(tab);
  };

  return (
    <>
      <nav className="settings-tabs" aria-label="Settings sections">
        {SETTINGS_TABS.map((tab) => {
          const href = settingsTabHref(tab.id);
          return (
            <a
              key={tab.id}
              id={`settings-tab-${tab.id}`}
              href={href}
              className="settings-tab"
              aria-current={active === tab.id ? 'page' : undefined}
              aria-controls={`settings-panel-${tab.id}`}
              onClick={(event) => openTab(event, tab.id, href)}
            >
              {tab.label}
            </a>
          );
        })}
      </nav>
      {SETTINGS_TABS.map((tab) => {
        const panel = panels.find((candidate) => candidate.id === tab.id);
        if (!panel) return null;
        return (
          <div
            key={tab.id}
            id={`settings-panel-${tab.id}`}
            className="settings-panel"
            role="region"
            aria-labelledby={`settings-tab-${tab.id}`}
            hidden={active !== tab.id}
          >
            {panel.content}
          </div>
        );
      })}
    </>
  );
}
