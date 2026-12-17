import Link from 'next/link';
import { Icon } from '@shared-ui/icons';
import { ExtensionLink } from '@/components/extension-link';
import { settingsTabHref } from '@/lib/settings-tabs';

/**
 * First-run actions for an empty job list, shared by Home and the board so the next step is the same in both:
 * add a job, connect the browser extension, or import what the owner already tracks.
 */
export function StartGuide() {
  return (
    <section className="empty start-guide" aria-labelledby="start-guide-h">
      <h2 id="start-guide-h">Get started</h2>
      <p>Add a job by hand, connect the browser extension, or bring over what you already track.</p>
      <ol className="start-actions">
        <li className="start-action">
          <div>
            <strong>Add a job</strong>
            <span>Paste a posting link or enter the company and role.</span>
          </div>
          <Link href="/jobs/new" className="btn primary"><Icon name="plus" />Add job</Link>
        </li>
        <li className="start-action">
          <div>
            <strong>Connect the browser extension</strong>
            <span>Fill application forms in your browser and log them as you apply.</span>
          </div>
          <ExtensionLink className="btn" connectedText={<span className="hint">Extension connected</span>}>
            Connect extension
          </ExtensionLink>
        </li>
        <li className="start-action">
          <div>
            <strong>Import your search</strong>
            <span>Bring in an izipply backup or a spreadsheet from another tracker.</span>
          </div>
          <Link href={`${settingsTabHref('data')}#import-h`} className="btn"><Icon name="upload" />Import</Link>
        </li>
      </ol>
    </section>
  );
}
