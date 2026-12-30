import type { Metadata } from 'next';
import Link from 'next/link';
import { CONNECTION_CONNECT } from '@shared/vocab';
import { AppearanceSettings } from '@/components/appearance-settings';
import { CalendarSubscription } from '@/components/calendar-subscription';
import { ConnectBrowser } from '@/components/connect-browser';
import { AgentTrust } from '@/components/agent-trust';
import { CreateDeviceToken } from '@/components/create-device-token';
import { CsvImport } from '@/components/csv-import';
import { DesktopNotifications } from '@/components/desktop-notifications';
import { ExtensionConnection } from '@/components/extension-connection';
import { FollowUpTemplatesForm } from '@/components/follow-up-templates';
import { GMAIL_HEALTH_DOT, gmailHeadline } from '@/components/gmail-health';
import { PageHydration } from '@/components/hydration-mark';
import { ImportBackup } from '@/components/import-backup';
import { InstallPhone } from '@/components/install-phone';
import { SettingsTabs } from '@/components/settings-tabs';
import { ServerUpdate } from '@/components/server-update';
import { SortingSettings } from '@/components/sorting-settings';
import { SystemHealthCard } from '@/components/system-health';
import { Button, SETTING_ACTION } from '@/components/ui/button';
import { disconnectGmailAction, restoreIgnoredFoundAction, revokeDeviceTokenAction, signOutAction, syncGmailAction } from '@/lib/actions';
import { requireOwner } from '@/lib/auth';
import { readCalendarFeed } from '@/lib/calendar-feed';
import { agoInline, clockTime, shortDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { listDeviceTokens } from '@/lib/device-tokens';
import { ignoredApplications } from '@/lib/emails';
import { browserSync } from '@/lib/extension-connection';
import { gmailHealth, gmailSettingsRow } from '@/lib/gmail-account';
import { waitingCount } from '@/lib/gmail-sync';
import { availableJudges, sortingSettings } from '@/lib/judge';
import { prolifeConfig } from '@/lib/prolife/config';
import { trashCount } from '@/lib/purge-jobs';
import { readUpdateStatus, selfUpdateEnabled } from '@/lib/self-update';
import { getSystemHealth } from '@/lib/system-health';
import { initialSettingsTab } from '@/lib/settings-tabs';
import { readFollowUpTemplates } from '@/lib/template-store';
import { TRASH_DAYS } from '@/lib/trash';

export const metadata: Metadata = { title: 'Settings' };

const RETURNED: Record<string, string> = {
  connected: 'Gmail is connected. izipply is reading the last 12 months, a few emails at a time.',
  cancelled: 'Gmail wasn’t connected.',
  'wrong-account': 'Connect the Gmail account you sign in to izipply with.',
  failed: 'Google didn’t finish connecting Gmail. Try again.',
};

export default async function Settings({ searchParams }: { searchParams: Promise<{ gmail?: string; tab?: string }> }) {
  await requireOwner();
  const [account, waiting, sorting, devices, templates, trashed, ignored, lastSync, feed, { gmail, tab }] = await Promise.all([
    gmailSettingsRow(db),
    waitingCount(db),
    sortingSettings(db),
    listDeviceTokens(db),
    readFollowUpTemplates(db),
    trashCount(db),
    ignoredApplications(db),
    browserSync(),
    readCalendarFeed(db),
    searchParams,
  ]);
  const health = await getSystemHealth(db);
  const judges = availableJudges().map(({ name, label }) => ({ name, label }));
  const returned = gmail ? RETURNED[gmail] : undefined;
  const activeTab = initialSettingsTab({ tab, gmail });
  // The worker renews the watch daily, so an expired one means it isn't running.
  const live = !!account?.watchExpiresAt && account.watchExpiresAt > new Date();
  // What the worker recorded, in the same words Today uses.
  const gmailState = gmailHealth(account);
  const demo = isDemoMode();
  const canUpdate = !demo && selfUpdateEnabled();
  const updateStatus = canUpdate ? readUpdateStatus() : null;
  return (
    <>
      <div className="topbar page-head narrow">
        <div><h1 className="crumb">Settings</h1></div>
        <ExtensionConnection lastSync={lastSync} now={new Date()} variant="head" />
      </div>
      <div className="content narrow">
        <SettingsTabs
          initialTab={activeTab}
          panels={[
            {
              id: 'appearance',
              content: (
                <section className="setting" aria-labelledby="appearance-h">
                  <AppearanceSettings />
                </section>
              ),
            },
            {
              id: 'connection',
              content: (
                <>
                  <section className="setting" aria-labelledby="connect-h">
                    {demo ? (
                      <div className="setting-body">
                        <h2 id="connect-h">{CONNECTION_CONNECT}</h2>
                        <p>Connecting a browser isn’t available in the demo. Changes stay in this visitor’s demo session and reset.</p>
                      </div>
                    ) : (
                      <ConnectBrowser />
                    )}
                  </section>
                  <section className="setting" aria-labelledby="gmail-h">
                    <div className="setting-body">
                      <h2 id="gmail-h">Gmail</h2>
                      {!demo && returned && <p role="status">{returned}</p>}
                      {demo ? (
                        <p>Gmail isn’t connected in the demo. The replies and emails shown in the demo are example data; no mailbox is read and no mail is sent.</p>
                      ) : account ? (
                        <>
                          <p className={`status ${GMAIL_HEALTH_DOT[gmailState.state]}`}>{gmailHeadline(gmailState)}</p>
                          <p>
                            {gmailState.state === 'ok'
                              ? live
                                ? 'Replies appear on Home as they arrive.'
                                : 'Replies appear on Home after each check. The live watch is off.'
                              : gmailState.state === 'reauth'
                                ? 'Google no longer accepts this connection, so new mail isn’t being read. Reconnect below.'
                                : gmailState.state === 'error'
                                  ? 'The last check had a problem, so replies may be late.'
                                  : live
                                    ? 'The mailbox is connected; the next check will read the mail that waited.'
                                    : 'No check has succeeded recently. Start the worker with pnpm worker.'}{' '}
                            {account.lastRunAt
                              ? `Last checked ${agoInline(account.lastRunAt)} at ${clockTime(account.lastRunAt)}.`
                              : 'Waiting for the first check.'}{' '}
                            {account.lastSuccessAt
                              ? `Last successful check ${agoInline(account.lastSuccessAt)} at ${clockTime(account.lastSuccessAt)}.`
                              : 'No check has finished reading Gmail yet.'}
                            {waiting > 0 && ` ${waiting} older ${waiting === 1 ? 'email' : 'emails'} left to read, a few at a time.`}
                          </p>
                          <p>Disconnecting deletes downloaded mail and every email you haven’t filed under a job.</p>
                          {account.problem && <p role="alert" className="problem">{account.problem}</p>}
                          {gmailState.state === 'reauth' && (
                            <p className="hint">
                              Reconnecting gives read-only access again. The worker then catches up on the job mail that
                              arrived while it couldn’t check — replies still reach Home as suggestions, and nothing is
                              added to your board or changed without your confirmation.
                            </p>
                          )}
                        </>
                      ) : (
                        <p>
                          Connect Gmail so replies to your applications show up on Home. izipply can only read mail, and keeps job
                          emails for 12 months. Those filed under a job stay with it.
                        </p>
                      )}
                    </div>
                    {!demo && (
                      <div className="setting-foot">
                        {account ? (
                          <>
                            {gmailState.state === 'reauth' && <Button asChild variant="primary" className={SETTING_ACTION}><a href="/api/gmail/connect">Reconnect Gmail</a></Button>}
                            <form action={disconnectGmailAction}><Button type="submit" variant="danger" className={SETTING_ACTION}>Disconnect</Button></form>
                            <form action={syncGmailAction}><Button type="submit" className={SETTING_ACTION}>Check now</Button></form>
                          </>
                        ) : (
                          <Button asChild variant="primary" className={SETTING_ACTION}><a href="/api/gmail/connect">Connect Gmail</a></Button>
                        )}
                      </div>
                    )}
                  </section>
                  <section className="setting" aria-labelledby="devices-h">
                    <div className="setting-body">
                      <h2 id="devices-h">Device tokens</h2>
                      {demo ? (
                        <p>Device tokens aren’t available in the demo. Sync and MCP clients are switched off.</p>
                      ) : (
                        <>
                          <p>
                            Connecting a browser above makes its token for you. Create one by hand for an MCP client, or for an
                            extension that can’t use a code. A token works only for the type you choose. To use one in the
                            extension, paste it and this site’s URL into the extension’s settings.
                          </p>
                          {devices.map((device) => (
                            <div className="row device" key={device.id}>
                              <div>
                                <strong>{device.name}</strong> <span className="hint">{device.scope === 'mcp' ? 'MCP client' : 'Browser extension'}</span>
                                <p className="hint">
                                  Created {shortDate(device.createdAt)}. {device.lastUsedAt ? `Last used ${shortDate(device.lastUsedAt)}.` : 'Never used.'}
                                </p>
                                {device.scope === 'mcp' && <AgentTrust id={device.id} name={device.name} value={device.autoAdd} />}
                              </div>
                              <form action={revokeDeviceTokenAction}>
                                <input type="hidden" name="id" value={device.id} />
                                <Button type="submit" variant="danger" aria-label={`Revoke token for ${device.name}`}>Revoke</Button>
                              </form>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                    {!demo && <CreateDeviceToken />}
                  </section>
                  <section className="setting" aria-labelledby="calendar-h">
                    {demo ? (
                      <div className="setting-body">
                        <h2 id="calendar-h">Calendar subscription</h2>
                        <p>The calendar subscription link isn’t available in the demo.</p>
                      </div>
                    ) : (
                      <CalendarSubscription initial={feed && {
                        createdAt: shortDate(feed.createdAt),
                        lastFetchedAt: feed.lastFetchedAt ? shortDate(feed.lastFetchedAt) : null,
                      }} />
                    )}
                  </section>
                  {prolifeConfig() && (
                    <section className="setting" aria-labelledby="prolife-h">
                      <div className="setting-body">
                        <h2 id="prolife-h">ProLife</h2>
                        <p>
                          Compare the applications ProLife prepared with your board, and add or link them one by one. izipply
                          reads your private ProLife repository from GitHub only while you review, and never writes to it.
                        </p>
                        <p className="hint">To disconnect, remove the ProLife token from this server’s settings. Jobs you added stay.</p>
                      </div>
                      <div className="setting-foot">
                        <Button asChild className={SETTING_ACTION}><Link href="/settings/prolife" prefetch={false}>Review applications</Link></Button>
                      </div>
                    </section>
                  )}
                </>
              ),
            },
            {
              id: 'sorting',
              content: (
                <section className="setting" aria-labelledby="judge-h">
                  <SortingSettings initial={sorting} judges={judges} />
                </section>
              ),
            },
            {
              id: 'templates',
              content: (
                <section className="setting" aria-labelledby="templates-h">
                  <FollowUpTemplatesForm initial={templates} />
                </section>
              ),
            },
            {
              id: 'data',
              content: (
                <>
                  <section className="setting" aria-labelledby="export-h">
                    <div className="setting-body">
                      <h2 id="export-h">Export your jobs</h2>
                      <p>
                        Download every job on your board with its notes. The JSON file also keeps each job’s status history,
                        posting text, contacts and schedule, plus your calendar entries, and you can import it here again, for
                        example on a new server. The spreadsheet has one row per job.
                      </p>
                      <p className="hint">
                        Emails, Gmail details, device tokens, settings and deleted jobs aren’t included. Your profile and resume
                        stay in the extension’s own backup.
                      </p>
                    </div>
                    <div className="setting-foot">
                      <Button asChild className={SETTING_ACTION}><a href="/api/export?format=json">Download JSON</a></Button>
                      <Button asChild className={SETTING_ACTION}><a href="/api/export?format=csv">Download spreadsheet (CSV)</a></Button>
                    </div>
                  </section>
                  <section className="setting" aria-labelledby="import-h">
                    <div className="setting-body">
                      <h2 id="import-h">Import jobs</h2>
                      {demo ? (
                        <p>Importing a backup isn’t available in the demo.</p>
                      ) : (
                        <p>
                          In the extension, open Settings, then Export backup. Choose that file here, or a JSON file from
                          Export your jobs. Only your job list, follow-up templates and calendar entries are uploaded. Your
                          profile and resume stay on your device.
                        </p>
                      )}
                    </div>
                    {!demo && (
                      <div className="setting-foot">
                        <ImportBackup />
                      </div>
                    )}
                  </section>
                  <section className="setting" aria-labelledby="csv-h">
                    <div className="setting-body">
                      <h2 id="csv-h">Import from a spreadsheet</h2>
                      {demo ? (
                        <p>Importing a spreadsheet isn’t available in the demo.</p>
                      ) : (
                        <>
                          <p>
                            Bring a list of applications from a CSV file. Match its columns, check the dry run, then
                            import. Rows land as saved jobs unless you keep the file’s status; jobs already on your
                            board are left untouched. Nothing is written until you press Import, and the file is
                            checked again first.
                          </p>
                          <p className="hint">
                            Dates use YYYY-MM-DD. Tags go in one cell, separated by commas. A malformed row is
                            reported with its line number and the rest of the file still imports in one go.
                          </p>
                          <CsvImport />
                        </>
                      )}
                    </div>
                  </section>
                  <section className="setting" aria-labelledby="trash-h">
                    <div className="setting-body">
                      <h2 id="trash-h">Trash</h2>
                      <p>
                        A job you delete moves here. You can restore it for {TRASH_DAYS} days, then the job and its emails are
                        erased for good.
                      </p>
                    </div>
                    <div className="setting-foot">
                      <Button asChild className={SETTING_ACTION}><Link href="/trash">Open Trash{trashed ? ` (${trashed})` : ''}</Link></Button>
                    </div>
                  </section>
                  {ignored.length > 0 && (
                    <section className="setting" aria-labelledby="ignored-h">
                      <div className="setting-body">
                        <h2 id="ignored-h">Ignored mail</h2>
                        <p>
                          Applications you set aside from Found in your email. Restoring one puts it back for review, or
                          files it under the job you already track, so nothing is added twice.
                        </p>
                        {ignored.map((app) => (
                          <div className="row device" key={app.key}>
                            <div>
                              <strong>{app.company}</strong>
                              <p className="hint">
                                {app.role || app.subject || 'No role recorded'} · last email {shortDate(app.last)}
                              </p>
                            </div>
                            <form action={restoreIgnoredFoundAction}>
                              {app.ids.map((id) => <input key={id} type="hidden" name="id" value={id} />)}
                              <Button type="submit" aria-label={`Restore ${app.company}`}>Restore</Button>
                            </form>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              ),
            },
            {
              id: 'system',
              content: (
                <>
                  {canUpdate && updateStatus && <ServerUpdate version={health.version} initialStatus={updateStatus} />}
                  <SystemHealthCard health={health} />
                  <section className="setting" aria-labelledby="notifications-h">
                    {demo ? (
                      <div className="setting-body">
                        <h2 id="notifications-h">Notifications</h2>
                        <p>Desktop notifications aren’t available in the demo.</p>
                      </div>
                    ) : (
                      <DesktopNotifications />
                    )}
                  </section>
                  <InstallPhone />
                  <section className="setting" aria-labelledby="account-h">
                    <div className="setting-body">
                      <h2 id="account-h">Account</h2>
                    </div>
                    <div className="setting-foot">
                      <form action={signOutAction}><Button type="submit" className={SETTING_ACTION}>Sign out</Button></form>
                    </div>
                  </section>
                </>
              ),
            },
          ]}
        />
      </div>
      <PageHydration />
    </>
  );
}
