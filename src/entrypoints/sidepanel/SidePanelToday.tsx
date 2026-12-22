import { useState } from 'react';
import { scoreAtsFit } from '@/lib/ats-fit';
import { RESUME_FIT } from '@/lib/vocab';
import { Icon } from '@/ui/icons';
import { browser } from 'wxt/browser';
import { relativeDay, sentToday } from '@/lib/dates';
import { needsNameCheck } from '@/lib/name-check';
import { NOTIFICATION_KIND_STATUS, kindLabel } from '@/lib/notifications';
import type { WaitingNotifications } from '@/lib/notifications-state';
import { serverJobLink, serverLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { launch } from '@/lib/tasks';
import type { Application } from '@/lib/types';
import { FixDetailsForm } from '@/ui/NextStepView';

const openUrl = (url: string) => launch('opening a job', () => browser.tabs.create({ url }));
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

/** Every application sent today, newest first, so a wrong or missing company shows up while applying. */
function SentToday({ applications, sync }: { applications: Application[]; sync?: SyncStatus }) {
  const [editing, setEditing] = useState<string | null>(null);
  const rows = sentToday(applications);
  const close = () => setEditing(null);
  return (
    <section className="sent-today" aria-labelledby="sent-today-h">
      <h2 id="sent-today-h" className="side-head">
        Sent today
        <span className="n">{rows.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="side-empty">Nothing sent today yet.</p>
      ) : (
        <ul className="sent-list">
          {rows.map((app) => {
            const check = needsNameCheck(app);
            const open = editing === app.id;
            return (
              <li key={app.id} className="sent-item" data-check={check || undefined}>
                <div className="sent-row">
                  <button type="button" className="sent-open" onClick={() => openUrl((sync && serverJobLink(sync, app.id)) ?? browser.runtime.getURL('/dashboard.html#'))}>
                    <span className="sent-company">{app.company.trim() || 'No company'}</span>
                    <span className="sent-role">{app.title.trim() || 'No role'}</span>
                  </button>
                  <span className="sent-side">
                    <time className="sent-time" dateTime={new Date(app.appliedAt!).toISOString()}>{clock(app.appliedAt!)}</time>
                    {check && (
                      <button type="button" className="sent-flag" aria-expanded={open} onClick={() => setEditing(open ? null : app.id)}>
                        Check name
                      </button>
                    )}
                  </span>
                </div>
                {open && (
                  <FixDetailsForm
                    applicationId={app.id}
                    company={app.company}
                    role={app.title}
                    onCancel={close}
                    onSaved={close}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The newest three waiting mail events in the side panel; each row opens its job or Today on the server. */
function NewMail({ waiting, sync }: { waiting: WaitingNotifications; sync?: SyncStatus }) {
  if (!waiting.events.length) return null;
  const rows = waiting.events.slice(0, 3);
  const more = waiting.total - rows.length;
  return (
    <section className="side-new" aria-labelledby="side-new-h">
      <h2 id="side-new-h" className="side-head">
        New
        <span className="n">{waiting.total}</span>
      </h2>
      <ul className="side-new-list">
        {rows.map((event) => {
          const link = sync && serverLink(sync, event.jobId ? `/jobs/${encodeURIComponent(event.jobId)}` : '/');
          const company = event.company ?? (!event.title ? 'Unknown company' : '');
          return (
            <li key={event.id}>
              <button type="button" className="side-new-row" disabled={!link} onClick={() => { if (link) openUrl(link); }}>
                <span className="side-new-what">
                  {company && <span className="side-new-company">{company}</span>}
                  {event.title && <span className="side-new-role">{event.title}</span>}
                </span>
                <span className="side-new-meta">
                  <span className={`status s-${NOTIFICATION_KIND_STATUS[event.kind]}`}>{kindLabel(event)}</span>
                  <span className="side-new-when">{relativeDay(event.at)}</span>
                </span>
              </button>
            </li>
          );
        })}
        {more > 0 && <li className="side-new-more">and {more} more</li>}
      </ul>
    </section>
  );
}

/** How well the owner's resume text covers an open posting. */
export function SidePanelFit({ reading = false, resumeText, title, postingText, requirements, tasks }: {
  /** The page is still opening the posting. The line keeps its place, so nothing moves when it arrives. */
  reading?: boolean;
  resumeText: string;
  title?: string;
  postingText?: string;
  requirements?: string[];
  tasks?: string[];
}) {
  const hasText = resumeText.trim() !== '';
  const fit = scoreAtsFit({ resumeText, title, postingText, requirements, tasks });
  const missing = fit.missingKeywords.slice(0, 8);
  return (
    <details className="side-fit">
      <summary>
        <Icon name="file" size={17} />
        <span>{RESUME_FIT}</span>
        <span className="side-fit-meta">
          {hasText && reading ? 'Reading the posting…' : hasText ? `${fit.score} score, ${fit.matchedKeywords.length} matched, ${fit.missingKeywords.length} missing` : 'Needs your resume text'}
        </span>
        <Icon name="chevron" size={15} />
      </summary>
      <div className="side-fit-body">
        {!hasText ? (
          <>
            <p>Add your resume text on the Profile page to see which requirements the posting mentions.</p>
            <button
              className="btn quiet side-fit-add"
              type="button"
              onClick={() => launch('opening the profile', () => browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html#profile') }))}
            >
              Add text
            </button>
          </>
        ) : reading ? null : missing.length ? (
          <>
            <p>Not in your resume text:</p>
            <ul className="side-fit-keywords" aria-label="Missing keywords">
              {missing.map((word) => <li key={word}>{word}</li>)}
            </ul>
          </>
        ) : (
          <p>Your resume text covers every keyword found.</p>
        )}
      </div>
    </details>
  );
}

export function SidePanelToday({ applications, sync, waiting }: {
  applications: Application[];
  sync?: SyncStatus;
  waiting: WaitingNotifications;
}) {
  return (
    <>
      <SentToday applications={applications} sync={sync} />
      <NewMail waiting={waiting} sync={sync} />
    </>
  );
}
