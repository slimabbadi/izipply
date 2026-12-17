import { useEffect, useState } from 'react';
import { launch } from '@/lib/tasks';
import { browser } from 'wxt/browser';
import type { Resume, Settings } from '@/lib/types';
import { saveAccent, updateSettings } from '@/lib/store';
import { clearNotifiedList } from '@/lib/notifications-state';
import { AccentPicker } from '@/ui/AccentPicker';
import { applicationsCsv, downloadText, restoreJson } from '@/lib/backup';
import { documentFileName, downloadStoredDocuments, storedDocuments } from '@/lib/csv';
import type { StoreData } from '@/ui/useStore';
import { useBackupExport } from './useBackupExport';
import { SyncSettings } from './SyncSettings';
import { SectionGroup } from './SectionGroup';
import { NAV_SETTINGS } from '@/lib/vocab';

interface PermissionsApi {
  contains?: (details: { permissions: string[] }) => Promise<boolean>;
  request?: (details: { permissions: string[] }) => Promise<boolean>;
  onAdded?: { addListener: (listener: () => void) => void; removeListener?: (listener: () => void) => void };
  onRemoved?: { addListener: (listener: () => void) => void; removeListener?: (listener: () => void) => void };
}

const notificationPermissions = () => (browser as unknown as { permissions?: PermissionsApi }).permissions;

export function SettingsPage({ data }: { data: StoreData }) {
  const { settings } = data;
  const backup = useBackupExport();
  // One message per section, so a result or a failure shows where the owner acted and leaves the others alone.
  const [message, setMessage] = useState('');
  const [documentMessage, setDocumentMessage] = useState('');
  const [formsMessage, setFormsMessage] = useState('');
  const [notificationsMessage, setNotificationsMessage] = useState('');
  const [notificationsAllowed, setNotificationsAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    const permissions = notificationPermissions();
    const check = () => {
      if (!permissions?.contains) {
        setNotificationsAllowed(false);
        return;
      }
      permissions.contains({ permissions: ['notifications'] }).then(
        (allowed) => { if (alive) setNotificationsAllowed(allowed); },
        (error: unknown) => {
          console.error('izipply: could not read the notification permission:', error);
          if (alive) setNotificationsAllowed(false);
        },
      );
    };
    check();
    const onPermissionChange = () => check();
    permissions?.onAdded?.addListener(onPermissionChange);
    permissions?.onRemoved?.addListener(onPermissionChange);
    return () => {
      alive = false;
      permissions?.onAdded?.removeListener?.(onPermissionChange);
      permissions?.onRemoved?.removeListener?.(onPermissionChange);
    };
  }, []);

  function toggleDesktopNotifications(on: boolean) {
    setNotificationsMessage('');
    if (!on) {
      attempt(setNotificationsMessage, 'save this setting', () => updateSettings({ desktopNotifications: false }));
      return;
    }
    const permissions = notificationPermissions();
    if (!permissions?.request) {
      setNotificationsMessage('This browser can’t ask for notification permission.');
      return;
    }
    // Called straight from the switch click, while the browser still counts it as the owner’s gesture.
    let request: Promise<boolean>;
    try {
      request = Promise.resolve(permissions.request({ permissions: ['notifications'] }));
    } catch (error) {
      console.error('izipply: could not ask for notification permission:', error);
      setNotificationsMessage('Desktop notifications couldn’t be turned on. Try again.');
      return;
    }
    request.then(async (granted) => {
      if (!granted) {
        setNotificationsMessage('Desktop notifications weren’t allowed. Allow them for izipply in your browser’s settings, then try again.');
        return;
      }
      await updateSettings({ desktopNotifications: true });
      // What is already waiting is a backlog, not news: the next fetch marks it known.
      await clearNotifiedList();
      setNotificationsAllowed(true);
    }).catch((error: unknown) => {
      console.error('izipply: could not turn on desktop notifications:', error);
      setNotificationsMessage('Desktop notifications couldn’t be turned on. Try again.');
    });
  }
  /** Runs an action the owner started. A failure is logged and shown in that section, not dropped. */
  const attempt = (show: (text: string) => void, what: string, work: () => Promise<unknown>) => {
    show('');
    work().catch((error) => {
      console.error(`izipply: could not ${what}:`, error);
      show(`Couldn’t ${what}. Try again.`);
    });
  };
  const set = (show: (text: string) => void, patch: Partial<Settings>) =>
    attempt(show, 'save this setting', () => updateSettings(patch));
  const documents = storedDocuments(data);

  async function restore(file: File | undefined) {
    setMessage('');
    if (!file) return;
    if (!confirm('Restore your profile and saved answers from this file? If you’ve set up sync, backup jobs merge with your list. Otherwise they replace it.')) return;
    try {
      const result = await restoreJson(await file.text());
      const variants = result.variants || result.links
        ? ` Restored ${result.variants} ${result.variants === 1 ? 'variant' : 'variants'} and ${result.links} application ${result.links === 1 ? 'link' : 'links'}.`
        : '';
      setMessage(`Restored ${result.applications} jobs and ${result.answers} saved answers.${variants}`);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  async function saveDocument(file: Resume): Promise<void> {
    const filename = documentFileName(file.name);
    try {
      await browser.downloads.download({ url: file.dataUrl, filename });
    } catch {
      // Firefox can refuse data: URLs in the downloads API; an anchor saves the same local file.
      const link = document.createElement('a');
      link.href = file.dataUrl;
      link.download = filename;
      link.click();
    }
  }

  async function download(file: Resume, label: string) {
    setDocumentMessage('');
    const started = await downloadStoredDocuments([{ label, file }], saveDocument);
    setDocumentMessage(started
      ? `Downloading ${label.toLowerCase()}: ${file.name}.`
      : `Couldn’t download ${file.name}. Try again from this page.`);
  }

  async function downloadAll() {
    setDocumentMessage('');
    const started = await downloadStoredDocuments(documents, saveDocument);
    setDocumentMessage(started === documents.length
      ? `Started ${started} ${started === 1 ? 'download' : 'downloads'}.`
      : `Started ${started} of ${documents.length} downloads. Check your Downloads folder.`);
  }

  const last = settings.lastBackupAt ? new Date(settings.lastBackupAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{NAV_SETTINGS}</h1>
        </div>
      </header>

      <SectionGroup title="Sync & server" description="Connect to your own server." grid>
        <SyncSettings />
      </SectionGroup>

      <SectionGroup title="Backup & data" description="Export or restore data." grid>
        <section className="panel" aria-labelledby="backup-h">
          <h3 id="backup-h">Backup</h3>
          <p className="muted">
            Uninstalling the extension or clearing browser data deletes your local data. Keep a backup file somewhere safe.
          </p>
          <p className="small">{last ? `Last backup: ${last}` : 'No backup yet.'}</p>
          <div className="actions">
            <button className="btn primary" type="button" onClick={backup.run}>
              Export backup
            </button>
            <label className="btn">
              Restore from backup
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => launch('restoring the backup', () => restore(e.target.files?.[0]))} />
            </label>
            <button
              className="btn"
              type="button"
              onClick={() => {
                downloadText(applicationsCsv(data.applications), 'jobfill-applications.csv', 'text/csv');
                setMessage(`Exported all ${data.applications.length} jobs to a CSV file.`);
              }}
              disabled={!data.applications.length}
            >
              Export all jobs (CSV)
            </button>
          </div>
          <p className="hint">
            Columns: company, role, location, status, applied date, added date, source, posting URL and notes. Fields with
            commas or quotes are quoted so spreadsheets read them correctly.
          </p>
          {backup.message && <p className="form-message" role="status">{backup.message}</p>}
          {message && (
            <p className="form-message" role="status">
              {message}
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={settings.autoBackup} onChange={(e) => set(setMessage, { autoBackup: e.target.checked })} />
            <span>
              Save a backup every week automatically
              <br />
              <span className="muted small">Goes to your Downloads folder, under jobfill-backups.</span>
            </span>
          </label>
        </section>

        <section className="panel" aria-labelledby="settings-documents-h">
          <h3 id="settings-documents-h">Documents</h3>
          <p className="muted">The files saved with your profile. They stay in this browser; downloading copies them to your Downloads folder.</p>
          {documents.length === 0 ? (
            <p className="hint">
              No files saved yet. Add a resume or cover letter on the <a href="#profile">Profile page</a>.
            </p>
          ) : (
            documents.map(({ label, file }) => (
              <div className="resume" key={label}>
                <p>
                  <span className="doc-label">{label}</span>
                  <strong>{file.name}</strong> <span className="muted">({Math.max(1, Math.round(file.size / 1024))} KB)</span>
                </p>
                <button className="btn" type="button" onClick={() => attempt(setDocumentMessage, 'download this file', () => download(file, label))}>
                  Download
                </button>
              </div>
            ))
          )}
          {documents.length > 1 && (
            <div className="actions">
              <button className="btn" type="button" onClick={() => attempt(setDocumentMessage, 'download the files', downloadAll)}>
                Download all ({documents.length})
              </button>
            </div>
          )}
          {documentMessage && (
            <p className="form-message" role="status">
              {documentMessage}
            </p>
          )}
        </section>
      </SectionGroup>

      <SectionGroup title="Notifications & preferences" description="Look, alerts and form filling." grid>
        <section className="panel" aria-labelledby="appearance-h">
          <h3 id="appearance-h">Appearance</h3>
          <p className="muted">Buttons, links and selections take this colour. It follows your web app while sync is on, and stays in this browser when it’s off.</p>
          <AccentPicker save={saveAccent} />
        </section>

        <section className="panel" aria-labelledby="notifications-h">
          <h3 id="notifications-h">Notifications</h3>
          <p className="muted">When sync is on, izipply checks your server for new job mail while this browser is open.</p>
          <label className="check">
            <input
              type="checkbox"
              checked={notificationsAllowed && settings.desktopNotifications}
              onChange={(e) => toggleDesktopNotifications(e.target.checked)}
            />
            <span>
              Desktop notifications
              <br />
              <span className="muted small">
                Off by default. Asks your browser for permission when you turn it on, then shows a notification for a
                reply to check or an application found in email. The New section in the popup always lists waiting mail.
              </span>
            </span>
          </label>
          {notificationsMessage && <p className="form-message" role="alert">{notificationsMessage}</p>}
        </section>

        <section className="panel" aria-labelledby="forms-h">
          <h3 id="forms-h">Filling forms</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.overwriteFilled}
              onChange={(e) => set(setFormsMessage, { overwriteFilled: e.target.checked })}
            />
            <span>
              Replace answers already in a form
              <br />
              <span className="muted small">Off by default, so whatever a site pre-filled from your account stays.</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.learnAnswers} onChange={(e) => set(setFormsMessage, { learnAnswers: e.target.checked })} />
            <span>
              Save new answers when I submit an application
              <br />
              <span className="muted small">Passwords and ID numbers are never saved.</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.savePostingText} onChange={(e) => set(setFormsMessage, { savePostingText: e.target.checked })} />
            <span>
              Save the posting text
              <br />
              <span className="muted small">
                Keeps the visible posting description when you record a job, so it stays if the posting comes down. Text you
                pasted or changed is never overwritten.
              </span>
            </span>
          </label>
          <div className="row narrow">
            <label className="field">
              <span>Daily goal</span>
              <input
                type="number"
                min={0}
                max={200}
                value={settings.dailyGoal}
                onChange={(e) => set(setFormsMessage, { dailyGoal: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.dailyGoalPrompt}
              onChange={(e) => set(setFormsMessage, { dailyGoalPrompt: e.target.checked })}
            />
            <span>
              Show today’s goal once a day
              <br />
              <span className="muted small">Appears in the toolbar popup once per local day. Turn it off here any time.</span>
            </span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.reportUnsupportedForms}
              onChange={(e) => set(setFormsMessage, { reportUnsupportedForms: e.target.checked })}
            />
            <span>
              Preview reports for forms izipply can’t fill
              <br />
              <span className="muted small">
                Off by default. The side panel shows the site’s domain, page language and field count a report would hold,
                never what you type. Sending isn’t available yet.
              </span>
            </span>
          </label>
          <p className="small">
            Keyboard shortcuts: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> fills a form, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>{' '}
            opens this dashboard, and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>1</kbd>–<kbd>5</kbd> switch sections.{' '}
            <button
              className="btn quiet"
              type="button"
              onClick={() => attempt(setFormsMessage, 'open the shortcuts page', () => browser.tabs.create({ url: 'chrome://extensions/shortcuts' }))}
            >
              Change shortcut
            </button>
          </p>
          {formsMessage && (
            <p className="form-message" role="alert">
              {formsMessage}
            </p>
          )}
        </section>
      </SectionGroup>
    </>
  );
}
