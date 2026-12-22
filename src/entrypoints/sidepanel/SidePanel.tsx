import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { browser } from 'wxt/browser';
import { launch } from '@/lib/tasks';
import { findApplication, recordJob } from '@/lib/store';
import { linkedInJobId, OPEN_WAIT } from '@/lib/linkedin-match';
import { pageContext } from '@/lib/next-step';
import type { PageJobs } from '@/lib/jobs-in-view';
import { serverJobLink } from '@/lib/sync-status';
import { lastVariant, liveVariants } from '@/lib/variants';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { ConsentGate } from '@/ui/ConsentGate';
import { NextStepView } from '@/ui/NextStepView';
import { useStore } from '@/ui/useStore';
import { useSyncStatus } from '@/ui/useSyncStatus';
import { useWaitingNotifications } from '@/ui/useNotifications';
import { usePageSnapshot } from '@/ui/usePageSnapshot';
import type { SidePanelFit as Fit } from './SidePanelToday';
import { useLineUp } from './useLineUp';

const SidePanelAbout = lazy(() => import('./SidePanelAbout').then((module) => ({ default: module.SidePanelAbout })));
const SidePanelFields = lazy(() => import('./SidePanelFields').then((module) => ({ default: module.SidePanelFields })));
const SidePanelFit = lazy(() => import('./SidePanelToday').then((module) => ({ default: module.SidePanelFit })));
const SidePanelJobs = lazy(() => import('./SidePanelJobs').then((module) => ({ default: module.SidePanelJobs })));
const SidePanelToday = lazy(() => import('./SidePanelToday').then((module) => ({ default: module.SidePanelToday })));

function PageSidePanel() {
  const data = useStore();
  const sync = useSyncStatus();
  const waiting = useWaitingNotifications();
  const [windowId, setWindowId] = useState<number | null>(null);
  const [activeTabId, setActiveTabId] = useState<number | null | undefined>(undefined);
  const [tabRevision, setTabRevision] = useState(0);
  const [storeRevision, setStoreRevision] = useState(0);
  const [fieldsRefresh, setFieldsRefresh] = useState(0);
  const [chosenVariantId, setChosenVariantId] = useState<string | null | undefined>(undefined);
  const [jobs, setJobs] = useState<PageJobs>();
  const [picked, setPicked] = useState<{ tab: number; id: string; here: boolean }>();
  const [slow, setSlow] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [lineUpHint, setLineUpHint] = useState(false);
  const resultsTab = useRef<number | null>(null);
  const windowIdRef = useRef<number | null>(null);
  const activeTabRef = useRef<number | null | undefined>(undefined);
  const queryGen = useRef(0);
  activeTabRef.current = activeTabId;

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
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate this read when the side panel unmounts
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

  useEffect(() => {
    setChosenVariantId(undefined);
  }, [activeTabId, tabRevision]);

  const snapshot = usePageSnapshot({ mode: 'sidepanel', tabId: activeTabId, revision: tabRevision });
  const context = snapshot.page ? pageContext(snapshot.page, snapshot.form) : undefined;

  // Picking a job changes the address of a results page, so its list stays up while the page is read again.
  if (context) resultsTab.current = context.linkedInJobs ? activeTabId ?? null : null;
  const listTab = data && data.settings.enabled && !snapshot.unreachable && resultsTab.current === activeTabId ? activeTabId : null;

  // LinkedIn opens a posting by itself on every results page, so the panel shows the whole list until the owner picks one.
  const results = listTab != null && !!jobs?.results;
  const openId = snapshot.page ? linkedInJobId(snapshot.page.job.url) : undefined;
  const pickedId = picked && picked.tab === listTab ? picked.id : undefined;
  const isOpen = !!pickedId && pickedId === openId;
  // The list names a job LinkedIn hasn't opened, or has opened without its name.
  const named = isOpen && !!snapshot.page?.job.title && !!snapshot.page.job.company;
  const fromList = results && !named ? jobs?.picked : undefined;
  const showPicked = results && (isOpen || !!fromList);
  const overview = results && !showPicked;
  const listing = listTab != null && !jobs;
  const { wanted: lineUp, side, choose: chooseLineUp } = useLineUp();
  const matching = results && lineUp && side === 'left';
  const linedUp = matching && overview && !!jobs?.total;
  // Lined up, the panel reads as a margin of the page, so it takes the page's light or dark ground and a plain face.
  const beside = matching ? jobs?.ground : undefined;
  useLayoutEffect(() => {
    if (!beside) return;
    document.documentElement.dataset.beside = beside;
    return () => { delete document.documentElement.dataset.beside; };
  }, [beside]);

  const hasForm = !overview && !fromList && (context?.hasForm ?? false);
  const posting = !overview && !fromList && (context?.posting ?? false);

  const pick = useCallback((tab: number, id: string, here: boolean) => {
    setPicked({ tab, id, here });
  }, []);
  // A job clicked here opens on LinkedIn too. Its link is offered only when that hasn't happened in time.
  useEffect(() => {
    setSlow(false);
    if (!picked) return;
    const timer = setTimeout(() => setSlow(true), OPEN_WAIT);
    return () => clearTimeout(timer);
  }, [picked]);
  // A job opens where it is in the list, and the list moves only as far as it takes to show all of it.
  useLayoutEffect(() => { slot?.scrollIntoView({ block: 'nearest' }); }, [slot]);

  const apps = data?.applications ?? [];
  const variants = data?.variants ?? [];
  const live = liveVariants(variants);
  const defaultVariant = data ? lastVariant(variants, data.variantLinks ?? {}) : undefined;
  const selectedVariant = chosenVariantId === null
    ? undefined
    : typeof chosenVariantId === 'string'
      ? live.find((variant) => variant.id === chosenVariantId) ?? defaultVariant
      : defaultVariant;
  const variantId = selectedVariant?.id ?? null;

  const page = snapshot.page;
  const tracked = page && data ? findApplication(apps, page.job) ?? apps.find((app) => app.id === page.existing?.id) : page?.existing;
  const title = page?.job.title || tracked?.title;
  const requirements = tracked?.requirements ?? page?.job.requirements;
  const tasks = tracked?.tasks ?? page?.job.tasks;
  const postingText = tracked?.postingText;
  const reading = !!fromList && !slow;
  const fit: ComponentProps<typeof Fit> | undefined = reading || (posting && page)
    ? { reading, resumeText: data?.resumeText ?? '', title, postingText, requirements, tasks } : undefined;
  const other = showPicked ? jobs?.picked?.other : undefined;
  const otherLink = other && sync && serverJobLink(sync, other);

  return (
    <>
      <NextStepView
        mode="sidepanel"
        snapshot={fromList ? { page: { job: fromList.job, hasForm: false }, form: null, loading: false, unreachable: false, reload: snapshot.reload }
          : listing ? { ...snapshot, loading: true } : snapshot}
        tabId={activeTabId ?? undefined}
        windowId={windowId}
        variantId={variantId}
        hasResume={!!selectedVariant || !!data?.resume}
        jobs={jobs}
        overview={overview}
        bar={linedUp && jobs ? (
          <>
            <span className="next-bar">{jobs.fresh ? `${jobs.fresh} of ${jobs.total} new to you` : `Nothing new in ${jobs.total}`}</span>
            <button type="button" className="btn quiet" onClick={() => chooseLineUp(false)}>Show as list</button>
          </>
        ) : undefined}
        into={slot}
        back={showPicked ? { focus: !!picked?.here, onClick: () => setPicked(undefined) } : undefined}
        history={showPicked ? jobs?.picked?.label : undefined}
        record={fromList ? (status) => recordJob(fromList.job, status) : undefined}
        extra={fromList && !isOpen && slow ? { label: 'Open on LinkedIn', onClick: () => launch('opening a job', () => browser.tabs.create({ url: fromList.job.url })) }
          : otherLink ? { label: 'See the other job', onClick: () => launch('opening a job', () => browser.tabs.create({ url: otherLink })) }
          : overview && !jobs?.total && openId && listTab != null ? { label: 'Show the open job', onClick: () => pick(listTab, openId, true) } : undefined}
        menuAction={side && overview && !linedUp && jobs?.total ? {
          label: 'Line up with LinkedIn’s list',
          onClick: () => {
            chooseLineUp(true);
            setLineUpHint(side === 'right');
          },
        } : undefined}
        onFieldsChanged={() => setFieldsRefresh((value) => value + 1)}
      >
        {hasForm && (
          <LazyBoundary>
            <SidePanelFields
              tabId={activeTabId}
              tabRevision={tabRevision}
              storeRevision={storeRevision + fieldsRefresh}
              chosenVariantId={chosenVariantId}
              onChooseVariant={setChosenVariantId}
            />
          </LazyBoundary>
        )}
        {fit && <LazyBoundary fallback={null}><SidePanelFit {...fit} /></LazyBoundary>}
      </NextStepView>
      {listTab != null && (
        <LazyBoundary fallback={null}>
          <SidePanelJobs
            key={listTab}
            tabId={listTab}
            tabRevision={tabRevision}
            applications={apps}
            sync={sync}
            pickedId={pickedId}
            open={showPicked}
            slot={setSlot}
            matching={matching}
            lineUpHint={lineUpHint && side === 'right'}
            onRead={setJobs}
            onPick={(id, here) => pick(listTab, id, here)}
            onPostingChange={snapshot.reload}
          />
        </LazyBoundary>
      )}
      {!linedUp && (
        <LazyBoundary fallback={null}>
          <SidePanelToday
            applications={apps}
            sync={sync}
            waiting={waiting}
          />
        </LazyBoundary>
      )}
      <LazyBoundary fallback={null}><SidePanelAbout sync={sync} serverVersion={waiting.serverVersion} /></LazyBoundary>
    </>
  );
}

export function SidePanel() {
  return (
    <div className="sidepanel">
      <ConsentGate mode="sidepanel"><PageSidePanel /></ConsentGate>
    </div>
  );
}
