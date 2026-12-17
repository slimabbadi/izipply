import { isDemoMode } from '@/lib/demo/mode';

/** Offers to connect Gmail where replies would otherwise be missing. Shown only while no mailbox is connected. */
export function GmailPrompt({ children }: { children: React.ReactNode }) {
  if (isDemoMode()) {
    return (
      <p className="prompt">
        <span>Gmail is off in the demo. Replies shown here are example data.</span>
      </p>
    );
  }
  return (
    <p className="prompt">
      <span>{children}</span>
      <a className="btn" href="/api/gmail/connect">Connect Gmail</a>
    </p>
  );
}
