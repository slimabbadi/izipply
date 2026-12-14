import { ExtensionConnection } from '@/components/extension-connection';
import { BrowserConnected } from '@/components/extension-link';
import { LiveRefresh } from '@/components/live-refresh';
import { Nav } from '@/components/nav';
import { NoticeProvider } from '@/components/notice';
import { requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { pendingEmailCount } from '@/lib/emails';
import { browserSync } from '@/lib/extension-connection';
import { pendingProposalCount } from '@/lib/mcp/proposals';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const version = process.env.JOBFILL_TAG || process.env.JOBFILL_VERSION || 'dev';
  const [replies, suggestions, lastSync] = await Promise.all([pendingEmailCount(db), pendingProposalCount(db), browserSync()]);
  return (
    <div className="shell">
      <Nav waiting={replies + suggestions}>
        <ExtensionConnection lastSync={lastSync} now={new Date()} variant="side" />
      </Nav>
      <NoticeProvider>
        <BrowserConnected value={lastSync !== null}>
          <main className="main">
            {children}
            <footer className="app-footer">
              <span>izipply</span>
              <span className="version">{version}</span>
            </footer>
          </main>
        </BrowserConnected>
      </NoticeProvider>
      <LiveRefresh />
    </div>
  );
}
