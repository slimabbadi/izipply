'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { SETTINGS_TABS, settingsTabForSection, settingsTabHref } from '@/lib/settings-tabs';
import type { SettingsTabId } from '@/lib/settings-tabs';

export interface SettingsPanel {
  id: SettingsTabId;
  content: ReactNode;
}

/** Link tabs for Settings, with the old section anchors still opening their tab. */
export function SettingsTabs({ initialTab, panels }: { initialTab: SettingsTabId; panels: SettingsPanel[] }) {
  const [active, setActive] = useState(initialTab);

  useEffect(() => {
    const sync = () => {
      const section = window.location.hash.slice(1);
      setActive(settingsTabForSection(section) ?? initialTab);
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
    const section = window.location.hash.slice(1);
    if (!section || settingsTabForSection(section) !== active) return;
    document.getElementById(section)?.scrollIntoView?.({ block: 'start' });
  }, [active]);

  return (
    <>
      <nav className="settings-tabs" aria-label="Settings sections">
        {SETTINGS_TABS.map((tab) => (
          <Link
            key={tab.id}
            id={`settings-tab-${tab.id}`}
            href={settingsTabHref(tab.id)}
            className="settings-tab"
            aria-current={active === tab.id ? 'page' : undefined}
            aria-controls={`settings-panel-${tab.id}`}
            onNavigate={() => setActive(tab.id)}
          >
            {tab.label}
          </Link>
        ))}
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
