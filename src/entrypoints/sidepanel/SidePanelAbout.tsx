import { browser } from 'wxt/browser';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import { newerRelease, REPO } from '@/lib/version';
import { SyncPill } from '@/ui/SyncPill';

const openUrl = (url: string) => launch('opening a link', () => browser.tabs.create({ url }));

/** The line that stays at the bottom of the panel: which izipply this is, whether it syncs, and when it is out of date. */
export function SidePanelAbout({ sync, serverVersion }: { sync?: SyncStatus; serverVersion?: string }) {
  const { version } = browser.runtime.getManifest();
  const newer = newerRelease(serverVersion, version);
  return (
    <footer className="side-about">
      {newer && (
        <p className="side-about-new" role="status">
          <span>Version {newer} is out. This is {version}.</span>
          <button type="button" onClick={() => openUrl(`${REPO}#install-the-extension`)}>How to update</button>
        </p>
      )}
      <div className="side-about-line">
        <span>Version {version}</span>
        <span className="side-about-sync">
          {sync && <>Sync <SyncPill status={sync} onClick={() => openUrl(browser.runtime.getURL('/dashboard.html#settings'))} /></>}
        </span>
        <button type="button" onClick={() => openUrl(`${REPO}/releases`)}>What’s new</button>
        <button type="button" onClick={() => openUrl(`${REPO}/issues`)}>Report a problem</button>
      </div>
    </footer>
  );
}
