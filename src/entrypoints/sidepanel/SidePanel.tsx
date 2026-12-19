import { lazy, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { browser } from 'wxt/browser';
import { launch } from '@/lib/tasks';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { PopupView } from '../popup/Popup';

const SidePanelFields = lazy(() => import('./SidePanelFields').then((module) => ({ default: module.SidePanelFields })));

type View = 'page' | 'fields';
const VIEWS: { id: View; label: string }[] = [
  { id: 'page', label: 'Page' },
  { id: 'fields', label: 'Fields' },
];

export function SidePanel() {
  const [view, setView] = useState<View>('page');
  const [fieldsOpened, setFieldsOpened] = useState(false);
  const [windowId, setWindowId] = useState<number | null>(null);
  const [activeTabId, setActiveTabId] = useState<number | null | undefined>(undefined);
  const [tabRevision, setTabRevision] = useState(0);
  const [storeRevision, setStoreRevision] = useState(0);
  const windowIdRef = useRef<number | null>(null);
  const activeTabRef = useRef<number | null | undefined>(undefined);
  const queryGen = useRef(0);
  const pageTabRef = useRef<HTMLButtonElement>(null);
  const fieldsTabRef = useRef<HTMLButtonElement>(null);
  activeTabRef.current = activeTabId;

  const selectView = (next: View, focus = false) => {
    setView(next);
    if (next === 'fields') setFieldsOpened(true);
    if (focus) (next === 'page' ? pageTabRef : fieldsTabRef).current?.focus();
  };

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: View) {
    const order: View[] = ['page', 'fields'];
    let index = order.indexOf(current);
    if (event.key === 'ArrowRight') index = (index + 1) % order.length;
    else if (event.key === 'ArrowLeft') index = (index - 1 + order.length) % order.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = order.length - 1;
    else return;
    event.preventDefault();
    selectView(order[index]!, true);
  }

  // Capture the window this side panel belongs to once, then follow that window's active tab.
  useEffect(() => {
    let alive = true;
    const gen = ++queryGen.current;
    launch('finding the active tab for the side panel', async () => {
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!alive || queryGen.current !== gen) return;
        const hostWindow = tab?.windowId ?? null;
        windowIdRef.current = hostWindow;
        setWindowId(hostWindow);
        setActiveTabId(tab?.id ?? null);
      } catch (error) {
        console.error('izipply: could not find the active tab for the side panel:', error);
        if (!alive || queryGen.current !== gen) return;
        setWindowId(null);
        setActiveTabId(null);
      }
    });
    return () => {
      alive = false;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate the initial active-tab query on unmount
      if (queryGen.current === gen) queryGen.current++;
    };
  }, []);

  useEffect(() => {
    const refreshActiveTab = () => {
      const generation = ++queryGen.current;
      const hostWindow = windowIdRef.current;
      launch('finding the active tab for the side panel', async () => {
        try {
          const tabs = hostWindow != null
            ? await browser.tabs.query({ active: true, windowId: hostWindow })
            : await browser.tabs.query({ active: true, currentWindow: true });
          if (queryGen.current !== generation) return;
          setActiveTabId(tabs[0]?.id ?? null);
        } catch (error) {
          if (queryGen.current !== generation) return;
          console.error('izipply: could not find the active tab for the side panel:', error);
          setActiveTabId(null);
        }
      });
    };

    const onActivated: Parameters<typeof browser.tabs.onActivated.addListener>[0] = (info) => {
      const host = windowIdRef.current;
      if (host != null && info.windowId !== host) return;
      queryGen.current++;
      setActiveTabId(info.tabId);
      setTabRevision((value) => value + 1);
    };
    const onUpdated: Parameters<typeof browser.tabs.onUpdated.addListener>[0] = (tab, change) => {
      if (tab !== activeTabRef.current) return;
      if (change.status === 'complete' || change.url !== undefined) setTabRevision((value) => value + 1);
    };
    const onRemoved: Parameters<typeof browser.tabs.onRemoved.addListener>[0] = (tab) => {
      if (tab !== activeTabRef.current) return;
      setActiveTabId(undefined);
      refreshActiveTab();
    };
    const onStorage: Parameters<typeof browser.storage.onChanged.addListener>[0] = (_changes, area) => {
      if (area === 'local') setStoreRevision((value) => value + 1);
    };

    browser.tabs.onActivated.addListener(onActivated);
    browser.tabs.onUpdated.addListener(onUpdated);
    browser.tabs.onRemoved.addListener(onRemoved);
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate a pending active-tab query when unmounting
      queryGen.current++;
      browser.tabs.onActivated.removeListener(onActivated);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.tabs.onRemoved.removeListener(onRemoved);
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  return (
    <div className="sidepanel">
      <div className="sidepanel-tabs" role="tablist" aria-label="Side panel">
        {VIEWS.map((item) => {
          const selected = view === item.id;
          return (
            <button
              key={item.id}
              ref={item.id === 'page' ? pageTabRef : fieldsTabRef}
              className="sidepanel-tab"
              id={`sidepanel-tab-${item.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`sidepanel-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectView(item.id)}
              onKeyDown={(event) => onTabKeyDown(event, item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div
        className="sidepanel-panel"
        id="sidepanel-panel-page"
        role="tabpanel"
        aria-labelledby="sidepanel-tab-page"
        hidden={view !== 'page'}
      >
        {activeTabId === undefined ? (
          <p className="muted" role="status">Looking at this page…</p>
        ) : activeTabId === null ? (
          <div className="empty" role="status">
            <p><strong>Can’t read this page</strong></p>
            <p className="muted">
              Browser pages and the Chrome Web Store are off-limits, so the panel can’t open here. Pages opened before
              installing izipply need a reload.
            </p>
          </div>
        ) : (
          <PopupView
            mode="sidepanel"
            tabId={activeTabId}
            windowId={windowId ?? undefined}
            revision={tabRevision}
            onOpenFields={() => selectView('fields')}
          />
        )}
      </div>
      <div
        className="sidepanel-panel"
        id="sidepanel-panel-fields"
        role="tabpanel"
        aria-labelledby="sidepanel-tab-fields"
        hidden={view !== 'fields'}
      >
        {fieldsOpened ? (
          <LazyBoundary>
            <SidePanelFields tabId={activeTabId} tabRevision={tabRevision} storeRevision={storeRevision} />
          </LazyBoundary>
        ) : null}
      </div>
    </div>
  );
}
