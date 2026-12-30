import { cookies } from 'next/headers';
import { AccountMenu } from '@/components/account-menu';
import { CheckEmail } from '@/components/check-email';
import { DemoLinkGuard } from '@/components/demo-link-guard';
import { ExtensionConnection } from '@/components/extension-connection';
import { BrowserConnected } from '@/components/extension-link';
import { LiveRefresh } from '@/components/live-refresh';
import { Nav } from '@/components/nav';
import { NoticeProvider } from '@/components/notice';
import { RouteChange } from '@/components/route-change';
import { UpdateCheck } from '@/components/update-check';
import { signOutAction, syncGmailAction } from '@/lib/actions';
import { account, requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { browserSync } from '@/lib/extension-connection';
import { gmailCheck } from '@/lib/gmail-account';
import { homeWaitingCount } from '@/lib/home';
import { scoutOrigin } from '@/lib/scout';
import { selfUpdateEnabled } from '@/lib/self-update';
import { SIDEBAR_COOKIE } from '@/lib/sidebar';
import { release } from '@/lib/telemetry';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const version = release();
  const demo = isDemoMode();
  const [user, waiting, lastSync, mail, jar] = await Promise.all([
    account(), homeWaitingCount(db), browserSync(), demo ? null : gmailCheck(db), cookies(),
  ]);
  return (
    <div className="shell bg-sidebar">
      {/* The sidebar's tools say how they went in the same toast as the pages. */}
      <NoticeProvider>
        <a href="#main" className="skip-link">Skip to content</a>
        <RouteChange />
        <Nav waiting={waiting} desk={scoutOrigin() !== null} rail={jar.get(SIDEBAR_COOKIE)?.value === 'rail'}>
          <CheckEmail mail={mail} demo={demo} check={syncGmailAction} />
          <UpdateCheck version={version} demo={demo} canUpdate={selfUpdateEnabled()} />
          <ExtensionConnection lastSync={lastSync} now={new Date()} variant="side" />
          <AccountMenu account={user} signOut={signOutAction} />
        </Nav>
        <BrowserConnected value={lastSync !== null}>
          {/* From 761px the page sits as an inset panel on the sidebar ground (shadcn's inset sidebar). */}
          <main id="main" tabIndex={-1} className="main desk:m-2 desk:ml-0 desk:overflow-clip desk:rounded-lg desk:border desk:border-border desk:bg-background">
            {children}
            <footer className="app-footer">
              <div className="app-footer-inner">
                <span>izipply</span>
                <span className="version">{version}</span>
              </div>
            </footer>
          </main>
        </BrowserConnected>
      </NoticeProvider>
      {!isDemoMode() && <LiveRefresh />}
      {isDemoMode() && <DemoLinkGuard />}
    </div>
  );
}
