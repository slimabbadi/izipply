import type { Metadata } from 'next';
import Link from 'next/link';
import { isUnsure } from '@shared/email-status';
import { isSent } from '@shared/types';
import { InConversation } from '@/components/conversations';
import { FoundApplications } from '@/components/found-applications';
import { GmailHealthRow } from '@/components/gmail-health';
import { HomeKept, UnlessKept } from '@/components/home-kept';
import { LatestAnswers, SentChart } from '@/components/home-side';
import { PageHydration } from '@/components/hydration-mark';
import { McpProposals } from '@/components/mcp-proposals';
import { ReplyList } from '@/components/reply-list';
import { StartGuide } from '@/components/start-guide';
import { TodaySchedule } from '@/components/today-schedule';
import { Button } from '@/components/ui/button';
import { WaitingJobs } from '@/components/waiting-jobs';
import type { WaitingJob } from '@/components/waiting-jobs';
import { NewMail } from '@/components/whats-new';
import { dueActivities, SCHEDULE_AHEAD } from '@/lib/activities';
import { ACTIVITY_LABEL } from '@/lib/activity-kind';
import { requireOwner } from '@/lib/auth';
import { ago, agoInline, calendarDay, dayLabel, dayOf, dayPlus, daysSince, longDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { contradicts, foundApplications, pendingEmails } from '@/lib/emails';
import { gmailHealth, gmailHealthRow } from '@/lib/gmail-account';
import { applicationStreak, jobsInConversation, recentRejections } from '@/lib/home';
import { confirmedInvitationOffers, invitationViewsForMessages } from '@/lib/invitations';
import { listJobCards } from '@/lib/jobs';
import { pendingProposals } from '@/lib/mcp/proposals';
import { isNoResponse } from '@/lib/no-response';
import { isClosed, QUIET_DAYS, UNLIKELY_DAYS, waitingSince } from '@/lib/stages';
import styles from './home.module.css';

export const metadata: Metadata = { title: 'Home' };

/** In a list of dates a deadline is just that; everything else keeps its own name. */
const KIND = { ...ACTIVITY_LABEL, deadline: 'Deadline' };

/** How many days the chart of sent applications goes back. */
const SENT_DAYS = 14;

/** "Today, 14:00" in the middle of a sentence. */
const inline = (label: string) => label.replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase());

/**
 * Home puts what is alive first: answers to confirm, jobs in conversation, then every application still waiting, the
 * fresh ones on top and the ones nobody is likely to answer folded away. A job is in one list only. Whatever is empty
 * stays out.
 */
export default async function Home() {
  await requireOwner();
  const now = new Date();
  const today = dayOf(now);
  const [jobs, emails, found, account, plans, proposals, streak, offers, talking, rejected] = await Promise.all([
    listJobCards(db),
    pendingEmails(db),
    foundApplications(db),
    gmailHealthRow(db),
    dueActivities(db, now, null),
    pendingProposals(db),
    applicationStreak(db, now),
    confirmedInvitationOffers(db, now),
    jobsInConversation(db),
    recentRejections(db, now),
  ]);
  const mailbox = account?.email ?? '';
  // What the worker last recorded, so the Gmail row never claims more than happened.
  const health = gmailHealth(account, now);
  const gmailStopped = health.state !== 'ok' && health.state !== 'never';
  const invites = await invitationViewsForMessages(db, emails.map((email) => email.id), now);
  const dayOrNull = (at: Date | null) => at && dayOf(at);
  const dated = (item: { day: string; time: string | null }) => `${dayLabel(item.day, now)}${item.time ? `, ${item.time}` : ''}`;

  const answering = new Set(emails.map((email) => email.jobId));
  const conversations = talking.filter((job) => !answering.has(job.id)).map((job) => {
    // The plans come soonest first.
    const interview = plans.find((item) => item.jobId === job.id && item.kind === 'interview');
    return { ...job, interview };
  });
  // An interview is said on its job's row in conversation, so Due soon leaves it out.
  const said = new Set(conversations.map((job) => job.interview?.id));
  const until = dayPlus(today, SCHEDULE_AHEAD);
  const due = plans.filter((item) => item.day <= until && !said.has(item.id));
  const later = new Map(plans.filter((item) => item.day > until).reverse().map((item) => [item.jobId, item]));

  // Waiting means nothing else on this page is about the job: no reply to confirm, nothing due soon.
  const handled = new Set([...answering, ...due.map((item) => item.jobId)]);
  const waiting: WaitingJob[] = jobs.flatMap((job) => {
    if (job.status !== 'applied' || !job.appliedAt || isNoResponse(job) || handled.has(job.id)) return [];
    const since = waitingSince(job.appliedAt, job.followedUpAt);
    const plan = later.get(job.id);
    return [{
      id: job.id, company: job.company, title: job.title, days: daysSince(since, now), followedUp: since !== job.appliedAt,
      planned: plan ? `${KIND[plan.kind]} ${dayLabel(plan.day, now)}` : null,
    }];
  });

  const quiet = waiting.filter((job) => job.days >= QUIET_DAYS && job.days <= UNLIKELY_DAYS && !job.planned).length;
  const waits = emails.length + found.length + proposals.length + quiet + offers.length + plans.filter((item) => item.day <= today).length;
  const allClosed = jobs.length > 0 && jobs.every((job) => isClosed(job.status) || isNoResponse(job));

  const sentOn = Map.groupBy(jobs.filter((job) => job.appliedAt && isSent(job.status)), (job) => dayOf(job.appliedAt!));
  const sentDays = Array.from({ length: SENT_DAYS }, (_, i) => {
    const day = dayPlus(today, i - SENT_DAYS + 1);
    return { day, count: sentOn.get(day)?.length ?? 0 };
  });

  return (
    <>
      <div className={`topbar page-head ${styles.head}`}>
        <div className={styles.title}>
          <h1 className="crumb">Home</h1>
          <p className="page-meta">{longDate(now)}</p>
        </div>
        {streak.days > 1 && (
          <p className={styles.streak}>
            Applied {streak.days} days in a row{streak.extendedToday ? '' : '. Send one today to keep it'}
          </p>
        )}
      </div>

      <div className={`content ${styles.page}`}>
        {gmailStopped && <GmailHealthRow health={health} />}

        {jobs.length === 0 && !found.length && <StartGuide />}

        <HomeKept>
          <NewMail replies={emails.map((email) => email.id)} found={found.flatMap((app) => app.ids)}>
            {jobs.length > 0 && waits === 0 && !gmailStopped && (
              <UnlessKept>
                <section className={styles.calm} aria-labelledby="calm-h">
                  <h2 id="calm-h">You’re all caught up</h2>
                  <p>{allClosed ? 'Every job on your list is closed. Add the next one when you’re ready.' : 'Nothing needs you right now.'}</p>
                  {allClosed && <Button asChild><Link href="/jobs/new">Add job</Link></Button>}
                </section>
              </UnlessKept>
            )}

            {/* Always mounted, so a row handled last stays in place after the server has nothing left to list. */}
            <ReplyList
              mailbox={mailbox}
              emails={emails.map((email) => ({
                id: email.id,
                from: email.from,
                subject: email.subject,
                excerpt: email.excerpt,
                phrase: email.phrase,
                kind: email.kind,
                jobId: email.jobId,
                unsure: isUnsure(email.confidence),
                reason: email.reason,
                contradicts: contradicts(email) ? { kind: email.wordsKind!, phrase: email.phrase } : null,
                at: email.receivedAt.getTime(),
                day: dayOf(email.receivedAt),
                when: agoInline(email.receivedAt, now),
                company: email.company,
                title: email.role,
                partial: email.partial,
                invited: email.invited,
                invites: invites.get(email.id) ?? [],
              }))}
              jobs={jobs.map((job) => ({ id: job.id, company: job.company, title: job.title, status: job.status, applied: dayOrNull(job.appliedAt) }))}
            />

            <InConversation jobs={conversations.map(({ interview, appliedAt, answeredAt, ...job }) => ({
              ...job,
              applied: dayOrNull(appliedAt),
              answered: dayOrNull(answeredAt),
              ago: answeredAt ? agoInline(answeredAt, now) : '',
              interview: interview ? {
                id: interview.id,
                text: interview.day < today ? `Interview was ${agoInline(calendarDay(interview.day), now)}` : `Interview ${inline(dated(interview))}`,
                notes: interview.notes,
                over: interview.day < today,
                now: interview.day <= today,
              } : null,
            }))} />

            {found.length > 0 && (
              <FoundApplications
                mailbox={mailbox}
                found={found.map((app) => ({
                  key: app.key,
                  company: app.company,
                  role: app.role,
                  status: app.status,
                  ids: app.ids,
                  subject: app.subject,
                  disputed: app.disputed,
                  inviteDisagrees: app.inviteDisagrees,
                  last: ago(app.last, now),
                }))}
              />
            )}

            {proposals.length > 0 && (
              <McpProposals proposals={proposals.map(({ createdAt, appliedAt: _applied, status: _status, ...proposal }) => ({ ...proposal, when: ago(createdAt, now) }))} />
            )}

            <div className={styles.columns}>
              <div className={styles.due}>
                <TodaySchedule offers={offers.map(({ view, jobId, company, jobTitle }) => ({ jobId, company, title: jobTitle, invite: view }))} rows={due.map((item) => ({
                  id: item.id,
                  jobId: item.jobId,
                  kind: KIND[item.kind],
                  company: item.company,
                  title: item.title,
                  at: `${item.day} ${item.time ?? '~'}`,
                  when: dated(item),
                  over: item.day < today,
                  now: item.day <= today,
                }))} />
              </div>
              <div className={styles.waiting}><WaitingJobs jobs={waiting} today={today} /></div>
              <div className={styles.numbers}>
                <SentChart days={sentDays} />
                <LatestAnswers answers={rejected.filter((job) => !answering.has(job.id)).map(({ appliedAt, answeredAt, ...job }) => ({ ...job, applied: dayOrNull(appliedAt), answered: dayOf(answeredAt) }))} />
              </div>
            </div>
          </NewMail>
        </HomeKept>

        {health.state === 'never' && <GmailHealthRow health={health} />}
      </div>
      <PageHydration />
    </>
  );
}
