import type { Metadata } from 'next';
import Link from 'next/link';
import { isUnsure } from '@shared/email-status';
import type { Status } from '@shared/types';
import { STATUS_LABEL } from '@shared/types';
import { FoundApplications } from '@/components/found-applications';
import { GmailHealthRow } from '@/components/gmail-health';
import { HomeSection } from '@/components/home-list';
import listStyles from '@/components/home-list.module.css';
import { PageHydration } from '@/components/hydration-mark';
import { McpProposals } from '@/components/mcp-proposals';
import { QuietJobs } from '@/components/quiet-jobs';
import { ReplyList } from '@/components/reply-list';
import { StartGuide } from '@/components/start-guide';
import { TodaySchedule } from '@/components/today-schedule';
import { Button } from '@/components/ui/button';
import { NewMail } from '@/components/whats-new';
import { dueActivities } from '@/lib/activities';
import { ACTIVITY_LABEL } from '@/lib/activity-kind';
import { requireOwner } from '@/lib/auth';
import { ago, dayLabel, dayOf, daysSince, longDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { contradicts, foundApplications, pendingEmails } from '@/lib/emails';
import { gmailHealth, gmailHealthRow } from '@/lib/gmail-account';
import { applicationStreak } from '@/lib/home';
import { confirmedInvitationOffers, invitationViewsForMessages } from '@/lib/invitations';
import { listJobCards } from '@/lib/jobs';
import { pendingProposals } from '@/lib/mcp/proposals';
import { isNoResponse } from '@/lib/no-response';
import { isClosed, QUIET_DAYS, waitingSince } from '@/lib/stages';
import styles from './home.module.css';

export const metadata: Metadata = { title: 'Home' };

/** The board's open stages, for the one line that says where the rest of the jobs are. */
const STAGES: { label: string; statuses: Status[] }[] = [
  { label: 'To send', statuses: ['saved', 'filled'] },
  { label: STATUS_LABEL.applied, statuses: ['applied'] },
  { label: STATUS_LABEL.interviewing, statuses: ['interviewing'] },
  { label: STATUS_LABEL.offer, statuses: ['offer'] },
];

/**
 * Home answers one question: what needs the owner now. Replies come first, then what has a date or
 * went quiet, then suggestions that can wait. Whatever is empty stays out. The rest lives on its own page.
 */
export default async function Home() {
  await requireOwner();
  const now = new Date();
  const today = dayOf(now);
  const [jobs, emails, found, account, due, proposals, streak, offers] = await Promise.all([
    listJobCards(db),
    pendingEmails(db),
    foundApplications(db),
    gmailHealthRow(db),
    dueActivities(db),
    pendingProposals(db),
    applicationStreak(db, now),
    confirmedInvitationOffers(db, now),
  ]);
  const mailbox = account?.email ?? '';
  // What the worker last recorded, so the Gmail row never claims more than happened.
  const health = gmailHealth(account, now);
  const gmailStopped = health.state !== 'ok' && health.state !== 'never';
  const invites = await invitationViewsForMessages(db, emails.map((email) => email.id), now);

  // A job is quiet only when nothing else on this page is about it: no reply waiting, nothing planned.
  const handled = new Set([...emails.map((email) => email.jobId), ...due.map((item) => item.jobId)]);
  const quiet = jobs.flatMap((job) => {
    if (job.status !== 'applied' || !job.appliedAt || isNoResponse(job) || handled.has(job.id)) return [];
    const since = waitingSince(job.appliedAt, job.followedUpAt);
    const days = daysSince(since, now);
    return days >= QUIET_DAYS ? [{ id: job.id, company: job.company, title: job.title, days, followedUp: since !== job.appliedAt }] : [];
  }).sort((a, b) => b.days - a.days);

  const waits = emails.length + found.length + proposals.length + quiet.length + offers.length + due.filter((item) => item.day <= today).length;
  const allClosed = jobs.length > 0 && jobs.every((job) => isClosed(job.status) || isNoResponse(job));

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

        {jobs.length > 0 && waits === 0 && !gmailStopped && (
          <section className={styles.calm} aria-labelledby="calm-h">
            <h2 id="calm-h">You’re all caught up</h2>
            <p>{allClosed ? 'Every job on your list is closed. Add the next one when you’re ready.' : 'Nothing needs you right now.'}</p>
            <Button asChild><Link href="/jobs/new">Add job</Link></Button>
          </section>
        )}

        <NewMail replies={emails.map((email) => email.id)} found={found.flatMap((app) => app.ids)}>
          {emails.length > 0 && (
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
                when: ago(email.receivedAt, now),
                company: email.company,
                title: email.role,
                partial: email.partial,
                invited: email.invited,
                invites: invites.get(email.id) ?? [],
              }))}
              jobs={jobs.map((job) => ({ id: job.id, company: job.company, title: job.title, status: job.status, noResponse: isNoResponse(job) }))}
            />
          )}

          {due.length + offers.length > 0 && (
            <TodaySchedule offers={offers.map(({ view, jobId, company, jobTitle }) => ({ jobId, company, title: jobTitle, invite: view }))} rows={due.map((item) => ({
              id: item.id,
              jobId: item.jobId,
              kind: item.kind === 'deadline' ? 'Deadline' : ACTIVITY_LABEL[item.kind],
              company: item.company,
              title: item.title,
              when: `${dayLabel(item.day, now)}${item.time ? `, ${item.time}` : ''}`,
              over: item.day < today,
              now: item.day <= today,
            }))} />
          )}

          {quiet.length > 0 && <QuietJobs jobs={quiet} today={today} />}

          {proposals.length > 0 && (
            <McpProposals proposals={proposals.map(({ createdAt, appliedAt: _applied, status: _status, ...proposal }) => ({ ...proposal, when: ago(createdAt, now) }))} />
          )}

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
        </NewMail>

        {jobs.length > 0 && !allClosed && (
          <HomeSection id="board" title="On your board" tool={<Link href="/board" className={listStyles.go}>All jobs</Link>}>
            <ul className={styles.stages}>
              {STAGES.map(({ label, statuses }) => {
                const count = jobs.filter((job) => statuses.includes(job.status) && !isNoResponse(job)).length;
                return (
                  <li key={label}>
                    <Link href={`/board?${statuses.map((status) => `status=${status}`).join('&')}`} className={`s-${statuses[0]}`}>
                      {label} <strong>{count}</strong>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </HomeSection>
        )}

        {health.state === 'never' && <GmailHealthRow health={health} />}
      </div>
      <PageHydration />
    </>
  );
}
