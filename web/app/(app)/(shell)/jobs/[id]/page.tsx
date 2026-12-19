import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { sanitizeCompanyMeta } from '@shared/job-details';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GmailPrompt } from '@/components/gmail-prompt';
import { PageHydration } from '@/components/hydration-mark';
import { InterviewPrep } from '@/components/interview-prep';
import { JobAtsFit } from '@/components/job-ats-fit';
import { JobCompany } from '@/components/job-company';
import styles from '@/components/job-detail.module.css';
import { JobFold } from '@/components/job-fold';
import { JobReferencePanel } from '@/components/job-reference';
import { JobTimeline } from '@/components/job-timeline';
import { JobForm } from '@/components/job-form';
import { JobRequirements } from '@/components/job-requirements';
import { JobSchedule } from '@/components/job-schedule';
import { DeleteJob, StatusPicker } from '@/components/job-status';
import { ARRANGEMENT_LABEL } from '@shared/types';
import { stageDurations } from '@/lib/analytics';
import { requireOwner } from '@/lib/auth';
import { FILL_COPY } from '@shared/vocab';
import { ACTIVITY_LABEL } from '@/lib/activity-kind';
import { listJobActivities } from '@/lib/activities';
import { dayOf, dayLabel, daysSince, clockTime, shortDate, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import { connectedMailbox } from '@/lib/gmail-account';
import { gmailJobSearchUrl, gmailMessageUrl, gmailSearchUrl } from '@/lib/gmail-link';
import { invitationViewsForMessages } from '@/lib/invitations';
import { companyOptions, getJob, importedAppliedEvent } from '@/lib/jobs';
import { jobBasics } from '@/lib/job-basics';
import { listPrepNotes } from '@/lib/prep';
import { postingFor } from '@/lib/job-reference';
import { readJobReference } from '@/lib/references';
import { readFollowUpTemplates } from '@/lib/template-store';
import { canFill, safeJobUrl } from '@/lib/job-fill';
import { isClosed, QUIET_DAYS } from '@/lib/stages';
import { isNoResponse } from '@/lib/no-response';
import { saveJobReferenceAction } from '@/lib/actions';

// The title and the page both need the job; read it once per request.
const loadJob = cache((id: string) => getJob(db, id));

export async function generateMetadata({ params }: PageProps<'/jobs/[id]'>): Promise<Metadata> {
  await requireOwner();
  const found = await loadJob((await params).id);
  const name = found && [found.job.company, found.job.title].filter(Boolean).join(', ');
  return { title: name || 'Job' };
}

export default async function JobPage({ params }: PageProps<'/jobs/[id]'>) {
  await requireOwner();
  const id = (await params).id;
  const found = await loadJob(id);
  if (!found) notFound();
  const now = new Date();
  const { job, events, emails, undo } = found;
  const [mailbox, activities, reference, prepNotes, templates, invites, companies] = await Promise.all([
    connectedMailbox(db),
    listJobActivities(db, id),
    readJobReference(db, id),
    listPrepNotes(db, id),
    readFollowUpTemplates(db),
    invitationViewsForMessages(db, emails.map((email) => email.id), now),
    companyOptions(db),
  ]);
  const stages = stageDurations(events);
  const today = dayOf(now);
  const noResponse = isNoResponse(job);
  const timeline = [
    ...events.map((e) => ({ id: e.id, updatedAt: e.at.getTime(), day: dayOf(e.at), when: shortDate(e.at), status: e.status, email: null, source: 'Status change' })),
    ...(job.noResponseAt
      ? [{ id: 'no-response', updatedAt: job.noResponseAt.getTime(), day: dayOf(job.noResponseAt), when: shortDate(job.noResponseAt), status: null, noResponse: true, email: null, source: 'No response' }]
      : []),
    ...emails.map((e) => ({
      id: e.id, updatedAt: e.receivedAt.getTime(), receivedAt: e.receivedAt.getTime(), when: shortDate(e.receivedAt),
      status: null, subject: e.subject, source: 'Email',
      email: { from: e.from, excerpt: e.excerpt, open: gmailMessageUrl(e.id, mailbox), search: gmailSearchUrl(e, mailbox), invites: invites.get(e.id) ?? [] },
      // A reply waiting on Today is shown here too, so the reply marker never points at hidden mail.
      waiting: e.state === 'pending',
    })),
  ];

  // The newest new reply in the list above: viewing this page covers it and everything older.
  const unseen = emails.filter((e) => e.unseen).map((e) => e.filedAt.getTime());
  const unseenThrough = unseen.length ? new Date(Math.max(...unseen)).toISOString() : null;

  const basics = jobBasics({
    company: job.company, title: job.title, status: job.status, appliedAt: job.appliedAt,
    noResponseAt: job.noResponseAt,
  }, now);

  // How long an application has gone unanswered, so the page says whether it needs a nudge.
  const waited = !noResponse && job.status === 'applied' && job.appliedAt ? daysSince(job.appliedAt) : null;
  const quiet = waited !== null && waited >= QUIET_DAYS;
  const sentOn = job.appliedAt ? shortDate(job.appliedAt) : '';

  // Opening the posting is all the web can do; the extension fills it from there. A closed job has nothing left to send.
  const postingUrl = safeJobUrl(job.url);
  const fillable = canFill(job);
  const search = mailbox && !emails.length ? gmailJobSearchUrl(job, mailbox) : null;
  // An older add wrote its own date as the first status. The owner can put the job's own date
  // back, one job at a time.
  const staleApplied = importedAppliedEvent(job, events);
  const correction = staleApplied && job.appliedAt
    ? { event: shortDate(staleApplied.at), sent: shortDate(job.appliedAt) }
    : undefined;

  const schedule = activities.map((a) => ({
    id: a.id, kind: a.kind, day: a.day, time: a.time, notes: a.notes, done: !!a.completedAt,
    label: a.time ? `${ACTIVITY_LABEL[a.kind]} at ${a.time}` : ACTIVITY_LABEL[a.kind],
    when: dayLabel(a.day, now),
    over: !a.completedAt && a.day < today,
  }));
  const interviews = activities.filter((a) => a.kind === 'interview').map((a) => ({
    id: a.id, day: a.day, time: a.time, notes: a.notes, done: !!a.completedAt,
    label: a.time ? `${ACTIVITY_LABEL[a.kind]} at ${a.time}` : ACTIVITY_LABEL[a.kind],
    when: dayLabel(a.day, now),
    // The row's own moment, so the downloaded file's revision follows the schedule across reloads.
    updatedAt: a.updatedAt.getTime(),
  }));
  const notes = prepNotes.map((note) => ({
    id: note.id, notes: note.notes, questions: note.questions,
    when: `${shortDate(note.createdAt)}, ${clockTime(note.createdAt)}`,
  }));
  const meta = sanitizeCompanyMeta(job.companyMeta);
  const terms = [meta.workMode, meta.employmentType, meta.salary].filter((term) => term !== undefined);
  const posting = postingFor(reference, job.postingText);
  const footer = !mailbox
    ? <GmailPrompt>Connect Gmail to see this job’s replies here.</GmailPrompt>
    : search && (
        <p className="prompt">
          <span>No emails are filed under this job yet.</span>
          <Button asChild><a href={search} target="_blank" rel="noopener noreferrer">Search Gmail<ExternalLink className="icon" size={16} aria-hidden /></a></Button>
        </p>
      );

  return (
    <>
      <div className="topbar">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/board">Jobs</Link>
          <ChevronRight className="icon" size={16} aria-hidden />
          <span aria-current="page">{job.company || job.title || 'Job'}</span>
        </nav>
        {postingUrl && (
          <div className="topbar-actions">
            <Button asChild><a href={postingUrl} target="_blank" rel="noopener noreferrer">Open posting<ExternalLink className="icon" size={16} aria-hidden /></a></Button>
          </div>
        )}
      </div>

      <div className="content">
        {/* The job's facts on the left; on desktop its one primary action sits at the right, as in the approved frame. */}
        <header className="job-head desk:grid-cols-[minmax(0,1fr)_auto] desk:gap-x-6">
          <div className="grid min-w-0 gap-1">
          <h1>{job.title || 'Untitled role'}</h1>
          <p>{[job.company, job.location].filter(Boolean).join(', ')}</p>
          {(job.arrangement || job.salary || job.favourite || job.tags.length > 0) && (
            <p className="job-meta">
              {job.favourite && <span className="job-flag">Favourite</span>}
              {job.arrangement && <span>{ARRANGEMENT_LABEL[job.arrangement]}</span>}
              {job.salary && <span>Salary {job.salary}</span>}
              {job.tags.map((tag) => <span key={tag} className="job-tag">{tag}</span>)}
            </p>
          )}
          {terms.length > 0 && (
            <ul className={styles.chips} aria-label="Terms">
              {terms.map((term, index) => <li key={index} className={styles.chip}>{term}</li>)}
            </ul>
          )}
          {job.noResponseAt ? (
            <p className="job-wait">Closed as no response on {shortDate(job.noResponseAt)}.</p>
          ) : waited !== null && (
            <p className="job-wait" data-quiet={quiet || undefined}>
              {waited === 0 ? 'Applied today.' : `Applied ${sentOn}, ${waited === 1 ? 'yesterday' : `${waited} days ago`}.`}
              {quiet && ' Worth a follow-up.'}
            </p>
          )}
          <div className={styles.status}>
            <StatusPicker jobId={job.id} status={job.status} undo={undo} noResponseAt={job.noResponseAt?.getTime() ?? null} name={job.company || job.title || 'Job'} />
          </div>
          </div>
          {fillable && postingUrl && (
            <div className="job-fill desk:mt-0 desk:max-w-64 desk:flex-col desk:items-end desk:self-start desk:text-right">
              <Button asChild variant="primary">
                <a href={postingUrl} target="_blank" rel="noopener noreferrer" aria-describedby="job-fill-hint">
                  {FILL_COPY.button}<ExternalLink className="icon" size={16} aria-hidden />
                </a>
              </Button>
              <p className="hint" id="job-fill-hint">{FILL_COPY.hint}</p>
            </div>
          )}
        </header>

        <div className={styles.workspace}>
          <div className={styles.column}>
            <JobTimeline key={job.id} jobId={job.id} basics={basics} unseenThrough={unseenThrough} timeline={timeline} added={shortDate(job.createdAt)} timeZone={timeZone} correction={correction} footer={footer} stages={stages} />
            <JobSchedule
              jobId={job.id}
              closed={isClosed(job.status) || noResponse}
              today={today}
              items={schedule}
            />
            <JobFold key={`fold-${job.id}`} name="details" title="Edit details">
              <JobForm
                job={{
                  id: job.id, company: job.company, title: job.title, location: job.location, url: job.url,
                  notes: job.notes, appliedOn: job.appliedAt ? dayOf(job.appliedAt) : '', salary: job.salary,
                  arrangement: job.arrangement, tags: job.tags, favourite: job.favourite,
                }}
                companies={companies.map((row) => row.company)}
              />
              <div className="panel-foot">
                <DeleteJob jobId={job.id} name={job.title || job.company} />
              </div>
            </JobFold>
          </div>

          <div className={styles.side}>
            <div className={styles.column}>
              <JobCompany key={`company-${job.id}`} jobId={job.id} companyMeta={meta} />
              <JobRequirements key={`lists-${job.id}`} jobId={job.id} requirements={job.requirements} tasks={job.tasks} posting={posting} />
              <JobAtsFit key={`fit-${job.id}`} title={job.title} requirements={job.requirements} tasks={job.tasks} posting={posting} />
            </div>
            <div className={styles.column}>
              <JobReferencePanel
                key={job.id}
                jobId={job.id}
                initialValue={reference}
                syncedPostingText={job.postingText}
                save={saveJobReferenceAction}
              />
              <InterviewPrep
                jobId={job.id}
                company={job.company}
                role={job.title}
                link={job.url}
                location={job.location}
                posting={posting}
                interviews={interviews}
                notes={notes}
                templates={templates}
                timeZone={timeZone}
              />
            </div>
          </div>
        </div>
      </div>
      <PageHydration />
    </>
  );
}
