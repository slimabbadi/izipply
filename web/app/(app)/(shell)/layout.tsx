import { AccountMenu } from '@/components/account-menu';
import { DemoLinkGuard } from '@/components/demo-link-guard';
import { ExtensionConnection } from '@/components/extension-connection';
import { BrowserConnected } from '@/components/extension-link';
import { LiveRefresh } from '@/components/live-refresh';
import { Nav } from '@/components/nav';
import { NoticeProvider } from '@/components/notice';
import { signOutAction } from '@/lib/actions';
import { account, requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { pendingEmailCount } from '@/lib/emails';
import { browserSync } from '@/lib/extension-connection';
import { pendingProposalCount } from '@/lib/mcp/proposals';
import { vercelAnalyticsSite } from '@/lib/site';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const version = process.env.JOBFILL_TAG || process.env.JOBFILL_VERSION || 'dev';
  const [user, replies, suggestions, lastSync] = await Promise.all([
    account(), pendingEmailCount(db), pendingProposalCount(db), browserSync(),
  ]);
  return (
    <div className="shell bg-sidebar">
      <Nav waiting={replies + suggestions}>
        <ExtensionConnection lastSync={lastSync} now={new Date()} variant="side" />
        <AccountMenu account={user} signOut={signOutAction} />
      </Nav>
      <NoticeProvider>
        <BrowserConnected value={lastSync !== null}>
          {/* From 761px the page sits as an inset panel on the sidebar ground (shadcn's inset sidebar). */}
          <main className="main desk:m-2 desk:ml-0 desk:overflow-clip desk:rounded-lg desk:border desk:border-border desk:bg-background">
            {children}
            <footer className="app-footer">
              <div className="app-footer-inner">
                <span>izipply</span>
                {vercelAnalyticsSite() === 'demo' && <a className="underline" href="/en/privacy">Privacy notice</a>}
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
