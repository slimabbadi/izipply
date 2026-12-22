import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { backupFileName, backupJson } from '@/lib/backup';
import { hasConsent, settleConsent } from '@/lib/consent';
import { downloadFile } from '@/lib/download';
import { getApplications, getSettings } from '@/lib/store';
import type { AnswerEdit, ApplicationEdit, RestoreMessage, VariantEdit } from '@/lib/store';
import { isStale } from '@/lib/dates';
import { ignoreMissingReceiver, onRequest, sendToTab } from '@/lib/messaging';
import { exchangePairingCode } from '@/lib/pairing-client';
import { logSyncFailure, SyncProblem, UNEXPECTED_SYNC_SETTINGS } from '@/lib/sync-error';
import { launch } from '@/lib/tasks';
import type { Settings } from '@/lib/types';
import {
  cleanUpStorage, configureSync, correctVariantLink, editLocalAnswer, editLocalVariant, getSyncStatus,
  handleRestoreMessage, kickSync, pauseSync, replyToApplicationEdit,
  serverLink, SYNC_ALARM, SYNC_RETRY, syncNow, testConnection, updateLocalProfile,
  saveLocalAccent, updateLocalSettings,
} from '@/lib/sync-client';
import { readState } from '@/lib/sync-status';
import { refreshNotifications, resetNotifications, watchNotificationClicks } from '@/lib/notifications-client';
import { openSidePanel, syncSidePanelBehavior } from '@/lib/side-panel';

const BACKUP_ALARM = 'weekly-backup';

type BackgroundMessage =
  | { type: 'open-dashboard'; tab?: string }
  | { type: 'panel-script' }
  | { type: 'edit-application'; edit: ApplicationEdit }
  | { type: 'edit-variant'; edit: VariantEdit }
  | { type: 'link-variant'; applicationId: string; variantId: string }
  | { type: 'update-profile'; fields: unknown }
  | { type: 'edit-answer'; edit: AnswerEdit }
  | { type: 'update-settings'; patch: Partial<Settings> }
  | { type: 'save-accent'; accent: unknown }
  | RestoreMessage
  | { type: 'sync-open' | 'sync-status' | 'sync-pause' | 'sync-now' }
  | { type: 'sync-test' | 'sync-enable'; url: string; token: string }
  | { type: 'sync-pair'; url: string; code: string };

async function startSync() {
  if (!(await browser.alarms.get(SYNC_ALARM))) {
    await browser.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
  }
  await kickSync();
  launch('checking notifications after sync', refreshNotifications);
}

/** A new server or token starts notifications fresh; every connection catches up after changing sync. */
async function configureAndRefresh(work: () => Promise<void>) {
  const before = await readState();
  await work();
  const after = await readState();
  if (before?.url !== after?.url || before?.token !== after?.token) await resetNotifications();
  launch('checking notifications after sync settings', refreshNotifications);
}

async function syncSettings(action: () => Promise<void>, secrets: () => readonly (string | undefined)[] = () => []) {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    logSyncFailure('izipply: sync settings failed:', error, secrets());
    return { ok: false, error: error instanceof SyncProblem ? error.message : UNEXPECTED_SYNC_SETTINGS };
  }
}

/**
 * Extension storage disappears with the extension, so a weekly copy goes to
 * Downloads/jobfill-backups. Firefox's event page downloads a Blob URL; Chrome's
 * service worker has no URL.createObjectURL and downloads a data: URL.
 */
async function backupIfDue() {
  const settings = await getSettings();
  if (!settings.autoBackup || !isStale(settings.lastBackupAt)) return;
  if (!(await getApplications()).length) return;
  await downloadFile(browser.downloads, { text: await backupJson(), type: 'application/json' }, {
    filename: `jobfill-backups/${backupFileName()}`,
    conflictAction: 'uniquify',
    saveAs: false,
  });
  await updateLocalSettings({ lastBackupAt: Date.now() });
}

/** Chrome's toolbar click opens the side panel unless the owner chose the popup. Firefox has no API and keeps the popup. */
async function applySidePanelBehavior() {
  const { toolbarOpens } = await getSettings();
  try {
    await syncSidePanelBehavior(toolbarOpens === 'sidepanel');
  } catch (error) {
    console.error('izipply: couldn’t update the side panel click behavior:', error);
  }
}

/** With sync on, the web app's board is the dashboard. Profile and the other extension-only tabs stay here. */
async function openDashboard(tab?: string) {
  const board = tab ? undefined : serverLink(await getSyncStatus(), '/board');
  await browser.tabs.create({ url: board ?? browser.runtime.getURL(`/dashboard.html#${tab ?? ''}`) });
}

export default defineBackground(() => {
  watchNotificationClicks();
  browser.runtime.onInstalled.addListener(({ reason }) => launch('setting up after install', async () => {
    // First, so an update doesn't leave open pages waiting on the rest of this.
    await settleConsent(reason);
    await cleanUpStorage();
    await applySidePanelBehavior();
    await browser.alarms.create(BACKUP_ALARM, { periodInMinutes: 6 * 60, delayInMinutes: 1 });
    if (reason === 'install') await browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html#welcome') });
    await startSync();
  }));

  browser.runtime.onStartup.addListener(() => launch('starting sync', async () => {
    await settleConsent('startup');
    await cleanUpStorage();
    await applySidePanelBehavior();
    await startSync();
  }));

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BACKUP_ALARM) launch('the weekly backup', backupIfDue);
    if (alarm.name === SYNC_ALARM || alarm.name === SYNC_RETRY) {
      launch('syncing', async () => {
        await kickSync();
        await refreshNotifications();
      });
    }
  });

  browser.commands.onCommand.addListener((command, tab) => launch('the fill shortcut', async () => {
    if (command === 'open-side-panel') {
      const open = async (windowId: number) => {
        try {
          await openSidePanel(windowId);
        } catch (error) {
          console.error('izipply: couldn’t open the side panel from its shortcut', error);
        }
      };
      // Called with the active tab the command fired in, while Chrome still grants the user gesture.
      if (tab?.windowId != null) await open(tab.windowId);
      else {
        const [active] = await browser.tabs.query({ active: true, currentWindow: true });
        if (active?.windowId != null) await open(active.windowId);
      }
      return;
    }
    if (command === 'open-dashboard') {
      try {
        await openDashboard('applications');
      } catch (error) {
        console.error('izipply: couldn’t open the dashboard from its shortcut', error);
      }
      return;
    }
    if (command !== 'fill-form') return;
    if (!(await hasConsent())) return openDashboard('welcome');
    if (!(await getSettings()).enabled) return;
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    // A tab with no content script (a browser page, or open since before install) has nothing to fill. A content
    // script that received the request and then failed is a real failure: it is rethrown for launch() to log.
    if (active?.id != null) await sendToTab(active.id, { type: 'fill' }).catch(ignoreMissingReceiver);
  }));

  onRequest((raw, sender) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return undefined;
    const msg = raw as BackgroundMessage;
    // The reply tells the page whether the tab opened, so the control that asked can say when it didn't.
    if (msg.type === 'open-dashboard') return openDashboard(msg.tab).then(() => true);
    // The page's filler asks for the panel only when it is opened; the panel's DOM and
    // styles are a separate content script, so pages that never open it never load them.
    if (msg.type === 'panel-script') {
      if (sender.tab?.id == null || (sender.frameId ?? 0) !== 0) return Promise.resolve(false);
      return browser.scripting.executeScript({
        target: { tabId: sender.tab.id, frameIds: [0] },
        files: ['/content-scripts/panel.js'],
      }).then((results) => results.some((result) => result.result === true));
    }
    if (msg.type === 'edit-application') return replyToApplicationEdit(msg.edit);
    if (msg.type === 'update-profile') return updateLocalProfile(msg.fields);
    if (msg.type === 'edit-answer') return editLocalAnswer(msg.edit);
    // Settings, variant edits and variant links change only from the extension's own pages: the popup and the dashboard.
    if (!sender.url?.startsWith(browser.runtime.getURL('/'))) return undefined;
    if (msg.type === 'update-settings') return updateLocalSettings(msg.patch).then(() => applySidePanelBehavior());
    if (msg.type === 'edit-variant') return editLocalVariant(msg.edit);
    if (msg.type === 'save-accent') return saveLocalAccent(msg.accent);
    if (sender.url?.split('#')[0] !== browser.runtime.getURL('/dashboard.html')) return undefined;
    switch (msg.type) {
      case 'link-variant': return correctVariantLink(msg.applicationId, msg.variantId);
      case 'restore-part':
      case 'restore-abort': return handleRestoreMessage(msg);
      case 'restore-commit': return handleRestoreMessage(msg).then(async (reply) => {
        if (reply?.ok) await applySidePanelBehavior();
        return reply;
      });
      case 'sync-open': return startSync();
      case 'sync-status': return getSyncStatus();
      case 'sync-now': return syncNow().then((result) => {
        launch('checking notifications after sync', refreshNotifications);
        return result;
      });
      case 'sync-test': return syncSettings(() => testConnection(msg.url, msg.token), () => [msg.token]);
      case 'sync-enable': return syncSettings(
        () => configureAndRefresh(() => configureSync(msg.url, msg.token)), () => [msg.token],
      );
      case 'sync-pause': return syncSettings(async () => {
        await pauseSync();
        await resetNotifications();
      });
      case 'sync-pair': {
        let issued: string | undefined;
        return syncSettings(() => configureAndRefresh(async () => {
          const { url, token } = await exchangePairingCode(msg.url, msg.code);
          issued = token;
          await configureSync(url, token);
        }), () => [msg.code, issued]);
      }
    }
    return undefined;
  });
});
