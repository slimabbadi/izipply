'use client';

import { useState, useTransition } from 'react';
import { filterItems, hasFilters, sortItems } from '@shared/list-view';
import { formatCalendarDay } from '@shared/calendar-day';
import { STATUS_LABEL, STATUSES } from '@shared/types';
import type { Status } from '@shared/types';
import { Mail } from 'lucide-react';
import { Highlight, ListControls } from '@shared-ui/ListControls';
import { ExpandEmails } from '@/components/expand-emails';
import { InterviewInvite } from '@/components/interview-invite';
import { JobBasics } from '@/components/job-basics';
import styles from '@/components/job-detail.module.css';
import { JobPanel } from '@/components/job-panel';
import { MarkViewed } from '@/components/mark-viewed';
import { useNotice } from '@/components/notice';
import type { InvitationView } from '@/lib/invitation-view';
import type { JobBasicsData } from '@/lib/job-basics';
import { NO_RESPONSE_LABEL } from '@/lib/no-response';
import { durationLabel, type StageAverage } from '@/lib/stages';
import { useListView } from '@/components/use-list-view';
import { correctAppliedDateAction, setEventDateAction } from '@/lib/actions';
import { Button } from '@/components/ui/button';

interface Event {
  id: string;
  /** Calendar day in the owner's time zone, for editing a response date. Absent when undated. */
  day?: string;
  when: string;
  /** True when the date of this status is unknown: shown without a date. */
  undated?: boolean;
  updatedAt: number;
  receivedAt?: number;
  subject?: string;
  status: Status | null;
  /** The web-only closure when the owner marked this job as no response. */
  noResponse?: boolean;
  /** `open` and `search` are Gmail links; search is null when the email has no subject or sender to search by. */
  email: { from: string; excerpt: string; open: string; search: string | null; invites?: InvitationView[] } | null;
  /** A reply linked to this job that still waits for the owner's decision on Today. */
  waiting?: boolean;
  source: string;
}

/** Statuses a reply brings: their date can be wrong in the history and is the owner's to correct. */
const RESPONSE_STATUSES = new Set<Status>(['interviewing', 'offer', 'rejected']);

/** An applied date an older add took from its own run, with the date the job itself records. */

/** A date action beside a timeline entry: quiet 12px text that only shows a surface on hover. */
const DATE_EDIT = 'h-auto px-2 py-1 text-count font-normal text-text-3';
export interface AppliedDateCorrection {
  event: string;
  sent: string;
}

export function JobTimeline({ jobId, unseenThrough, basics, timeline, added, timeZone, correction, footer, stages }: {
  jobId: string;
  /** Filing time of the newest reply here the owner has not seen, or null. */
  unseenThrough: string | null;
  basics: JobBasicsData;
  timeline: Event[];
  added: string;
  timeZone: string;
  correction?: AppliedDateCorrection;
  footer?: React.ReactNode;
  stages?: StageAverage[];
}) {
  // One search per job: the same URL prefix, but this job's own saved view.
  const { view, update, busy: viewBusy, restored } = useListView('history-', `history-${jobId}`);
  const show = useNotice();
  const [fixing, fix] = useTransition();
  const [saving, save] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const correct = (sent: string) => fix(async () => {
    try {
      const corrected = await correctAppliedDateAction(jobId);
      show(corrected ? `Applied is now dated ${sent}.` : 'This job’s applied date was already right.');
    } catch {
      show('The date didn’t save. Check your connection and try again.', undefined, { failed: true });
    }
  });
  const dated = (day: string) => formatCalendarDay(day, { day: 'numeric', month: 'short', year: 'numeric' });
  const retime = (event: { id: string; updatedAt: number; status?: Status }, day: string) => save(async () => {
    try {
      const saved = await setEventDateAction(jobId, event.id, new Date(event.updatedAt).toISOString(), day);
      if (!saved) {
        show('That date changed somewhere else. Reload the page to see it.', undefined, { failed: true });
        return;
      }
      setEditing(null);
      show(`${STATUS_LABEL[event.status!]} is now dated ${dated(day)}.`);
    } catch {
      show('The date didn’t save. Check your connection and try again.', undefined, { failed: true });
    }
  });
  const rows = timeline.map((event) => ({
    ...event,
    status: event.status ?? undefined,
    text: [
      event.email?.from ?? '', event.email?.excerpt ?? '',
      event.status ? STATUS_LABEL[event.status] : event.noResponse ? NO_RESPONSE_LABEL : '',
    ],
  }));
  const visible = sortItems(filterItems(rows, view, { timeZone, dateField: 'activity' }), view.sort || 'activity');
  // A search can hide a reply. Until every one is on screen, none of them counts as seen.
  const repliesShown = visible.filter((event) => event.email).length === rows.filter((event) => event.email).length;
  return (
    <JobPanel
      name="history"
      title="What’s happened"
      titleId="history-h"
      className={styles.history}
      actions={visible.filter((event) => event.email).length > 1 ? <ExpandEmails target="timeline" /> : undefined}
    >
      <MarkViewed jobId={jobId} through={restored && repliesShown ? unseenThrough : null} />
      <JobBasics {...basics} />
      {correction && (
        <div className="prompt" role="note">
          <span>
            Applied is dated {correction.event}, the day this job was added; the date sent is {correction.sent}.
            Other dates stay as they are.
          </span>
          <Button disabled={fixing} onClick={() => correct(correction.sent)}>
            {fixing ? 'Dating…' : `Date it ${correction.sent}`}
          </Button>
        </div>
      )}
      {/* Searching, filtering and sorting three events or fewer is noise, unless a saved view is still narrowing them. */}
      {(timeline.length > 3 || hasFilters(view)) && (
        <ListControls label="Search job history" placeholder="Search email or status" view={view} update={update} busy={viewBusy}
          count={visible.length} total={timeline.length} noun="events" dates={['activity', 'received']}
          sources={['Email', 'Status change']} statuses={STATUSES.filter((s) => rows.some((event) => event.status === s))}
          sorts={['activity-oldest']} defaultSort="Newest first" />
      )}
      <ol className="timeline" id="timeline">
        {visible.map((event) => (
          <li key={`${event.source}-${event.id}`}
            className={event.noResponse ? undefined : event.status ? `s-${event.status}` : 'is-email'}>
            {event.email ? (
              <details>
                <summary><Mail className="icon" size={16} aria-hidden /><span><Highlight text={event.subject || 'Email'} query={view.query} /></span></summary>
                <p className="from">{event.email.from}</p>
                <p><Highlight text={event.email.excerpt} query={view.query} /></p>
                {event.email.invites?.map((invite) => <InterviewInvite key={invite.uid} invite={invite} />)}
                <div className="row evidence-links">
                  <Button variant="quiet" asChild><a href={event.email.open} target="_blank" rel="noopener noreferrer">Open in Gmail</a></Button>
                  {event.email.search && (
                    <Button variant="quiet" asChild><a href={event.email.search} target="_blank" rel="noopener noreferrer">Search Gmail</a></Button>
                  )}
                </div>
              </details>
            ) : event.noResponse ? (
              <strong><Highlight text={NO_RESPONSE_LABEL} query={view.query} /></strong>
            ) : (
              <strong>{event.status && <Highlight text={STATUS_LABEL[event.status]} query={view.query} />}</strong>
            )}
            <span className="event-meta">
              {event.undated
                ? <span className="when">no date</span>
                : <time dateTime={new Date(event.updatedAt).toISOString()}>{event.when}</time>}
              {event.waiting && <Button variant="quiet" asChild className={DATE_EDIT}><a href="/#replies">Waiting for your check</a></Button>}
              {event.status && RESPONSE_STATUSES.has(event.status) && (
                editing === event.id ? (
                  <form className="event-date" onSubmit={(submit) => {
                    submit.preventDefault();
                    retime(event, String(new FormData(submit.currentTarget).get('day')));
                  }}>
                    <input type="date" name="day" defaultValue={event.day ?? ''} aria-label={`Date of ${STATUS_LABEL[event.status]}`} required />
                    <Button type="submit" size="sm" disabled={saving}>Save</Button>
                    <Button variant="quiet" className={DATE_EDIT} disabled={saving} onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (
                  <Button variant="quiet" className={DATE_EDIT} onClick={() => setEditing(event.id)}>Change date</Button>
                )
              )}
            </span>
          </li>
        ))}
        {timeline.length === 0 && <li><strong>Added</strong><time>{added}</time></li>}
      </ol>
      {stages && stages.length > 0 && (
        <div className="stage-times">
          <h3>Time in stage</h3>
          <ul>
            {stages.map((stage) => (
              <li key={stage.status} className={`s-${stage.status}`}>
                <span className="status">{STATUS_LABEL[stage.status]}</span>
                <span className="stage-time">{durationLabel(stage.days)}</span>
                <span className="stage-span-count">{stage.spans === 1 ? '1 change' : `${stage.spans} changes`}</span>
              </li>
            ))}
          </ul>
          <p className="hint">Worked out from the status changes below. The current stage has no end yet.</p>
        </div>
      )}
      {footer}
    </JobPanel>
  );
}
