import { LiveRefresh } from '@/components/live-refresh';
import { Nav } from '@/components/nav';
import { NoticeProvider } from '@/components/notice';
import { requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { pendingEmailCount } from '@/lib/emails';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const version = process.env.JOBFILL_TAG || process.env.JOBFILL_VERSION || 'dev';
  return (
    <div className="shell">
      <Nav waiting={await pendingEmailCount(db)} />
      <NoticeProvider>
        <main className="main">
          {children}
          <footer className="app-footer">
            <span>Jobfill</span>
            <span className="version">{version}</span>
          </footer>
        </main>
      </NoticeProvider>
      <LiveRefresh />
    </div>
  );
}
