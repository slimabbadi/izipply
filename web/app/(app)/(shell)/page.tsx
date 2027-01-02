import type { Metadata } from 'next';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { isUnsure } from '@shared/email-status';
import { isSent } from '@shared/types';
import { InConversation } from '@/components/conversations';
import { FoundApplications } from '@/components/found-applications';
import { GmailHealthRow } from '@/components/gmail-health';
import { HomeCustomize } from '@/components/home-customize';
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
import { nextFirst } from '@/lib/conversation-order';
import { ago, agoInline, calendarDay, dayLabel, dayOf, dayPlus, daysSince, longDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { contradicts, pendingEmails } from '@/lib/emails';
import { gmailHealth, gmailHealthRow } from '@/lib/gmail-account';
import {
  applicationStreak, jobsInConversation, recentRejections, requestConfirmedOffers, requestFoundApplications,
  requestHomeSettings, requestPendingProposals,
} from '@/lib/home';
import { HOME_SECTION_LABEL, hiddenSections, type HomeArea, type HomeSectionId } from '@/lib/home-layout';
import { invitationViewsForMessages } from '@/lib/invitations';
import { jobLinks, listHomeJobs } from '@/lib/jobs';
import { automaticAdditions } from '@/lib/mcp/automatic';
import { pairReceipts } from '@/lib/mcp/receipts';
import { isNoResponse } from '@/lib/no-response';
import { nextStep } from '@/lib/next-step';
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
 * stays out. That is the default: the owner can put the sections in another order and hide most of them.
 */
export default async function Home() {
  await requireOwner();
  const now = new Date();
  const today = dayOf(now);
  const [jobs, emails, mail, account, plans, proposals, added, streak, offers, talking, rejected, { layout, templates }] = await Promise.all([
    listHomeJobs(db),
    pendingEmails(db),
    requestFoundApplications(db),
    gmailHealthRow(db),
    dueActivities(db, now, null),
    requestPendingProposals(db),
    automaticAdditions(db),
    applicationStreak(db, now),
    requestConfirmedOffers(db, today),
    jobsInConversation(db),
    recentRejections(db, now),
    requestHomeSettings(db),
  ]);
  const hidden = hiddenSections(layout);
  // An application an agent suggested and the employer's receipt for it are one decision, so they are one row.
  const receipts = hidden.has('suggestions') ? new Map<string, never>() : pairReceipts(proposals, mail);
  const paired = new Set([...receipts.values()].map((app) => app.key));
  const found = mail.filter((app) => !paired.has(app.key));
  const mailbox = account?.email ?? '';
  // What the worker last recorded, so the Gmail row never claims more than happened.
  const health = gmailHealth(account, now);
  const gmailStopped = health.state !== 'ok' && health.state !== 'never';
  const invites = await invitationViewsForMessages(db, emails.map((email) => email.id), now);
  const dayOrNull = (at: Date | null) => at && dayOf(at);
  const dated = (item: { day: string; time: string | null }) => `${dayLabel(item.day, now)}${item.time ? `, ${item.time}` : ''}`;

  const answering = new Set(emails.map((email) => email.jobId));
  const conversations = nextFirst(talking.filter((job) => !answering.has(job.id)), plans, now).map((row) => {
    const offered = offers.find((offer) => offer.jobId === row.job.id && offer.view.kind === 'add');
    const interview = row.next?.kind === 'interview' ? (row.over ? 'past' as const : 'coming' as const) : null;
    const step = nextStep({ status: row.job.status, interview, invite: !!offered });
    return { ...row, step, invite: step === 'add-invite' ? offered!.view : null };
  });
  // An invite is said on its job's row in conversation too, so Due soon leaves it out.
  const invited = new Set(hidden.has('conversation') ? [] : conversations.flatMap((row) => row.invite?.uid ?? []));
  // A date is said on its job's row in conversation, so Due soon leaves it out.
  const said = new Set(hidden.has('conversation') ? [] : conversations.filter((row) => !row.invite).map((row) => row.next?.id));
  /** "Interview tomorrow, 14:00", "Offer to decide on by Thu 31 Dec", or when it was. */
  const nextText = (next: (typeof plans)[number], over: boolean) => {
    const was = `${agoInline(calendarDay(next.day), now)}${next.day === today && next.time ? `, ${next.time}` : ''}`;
    if (next.kind === 'deadline') return over ? `Offer deadline was ${was}` : `Offer to decide on by ${inline(dated(next))}`;
    return over ? `Interview was ${was}` : `Interview ${inline(dated(next))}`;
  };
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
  // Only the rows that offer a follow-up need the posting's address for its message.
  const links = await jobLinks(db, waiting.filter((job) => job.days >= QUIET_DAYS && !job.planned).map((job) => job.id));

  const quiet = waiting.filter((job) => job.days >= QUIET_DAYS && job.days <= UNLIKELY_DAYS && !job.planned).length;
  // A suggestion that can't be accepted any more asks for no decision, so it calls nobody to Home.
  const suggested = proposals.filter((proposal) => !proposal.problem).length;
  const waits = emails.length + found.length + suggested + quiet + offers.length + plans.filter((item) => item.day <= today).length;
  // The badge leaves out what sits in a hidden section, so Home says what waits there.
  const unseen = ([['found', found.length], ['suggestions', suggested], ['waiting', quiet]] as const)
    .filter(([id, count]) => count > 0 && hidden.has(id));
  const allClosed = jobs.length > 0 && jobs.every((job) => isClosed(job.status) || isNoResponse(job));

  const sentOn = Map.groupBy(jobs.filter((job) => job.appliedAt && isSent(job.status)), (job) => dayOf(job.appliedAt!));
  const sentDays = Array.from({ length: SENT_DAYS }, (_, i) => {
    const day = dayPlus(today, i - SENT_DAYS + 1);
    return { day, count: sentOn.get(day)?.length ?? 0 };
  });

  const shown = (area: HomeArea) => layout[area].filter((section) => section.on);
  const side = shown('side');
  // On a narrow page dates come before the waiting list, as long as the owner keeps them first.
  const dueFirst = side[0]?.id === 'due';
  const alone = {
    // Always mounted, so a row handled last stays in place after the server has nothing left to list.
    replies: (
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
    ),
    conversation: (
      <InConversation jobs={conversations.map(({ job: { appliedAt, answeredAt, ...job }, next, over, step, invite }) => ({
        ...job,
        step,
        invite: invite && { uid: invite.uid, messageId: invite.messageId, sequence: invite.sequence, when: invite.when },
        applied: dayOrNull(appliedAt),
        answered: dayOrNull(answeredAt),
        ago: answeredAt ? agoInline(answeredAt, now) : '',
        next: next ? { id: next.id, kind: KIND[next.kind], text: nextText(next, over), notes: next.notes, over, now: next.day <= today } : null,
      }))} />
    ),
    found: found.length > 0 && (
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
    ),
    suggestions: (proposals.length > 0 || added.length > 0) && (
      <McpProposals
        mailbox={mailbox}
        proposals={proposals.map(({ createdAt, appliedAt, separated: _separated, ...proposal }) => ({
          ...proposal,
          when: proposal.kind === 'add' && appliedAt ? `Sent ${agoInline(appliedAt, now)}` : ago(createdAt, now),
          receipt: receipts.has(proposal.id) ? { ids: receipts.get(proposal.id)!.ids } : undefined,
        }))}
        added={added.map(({ addedAt, ...item }) => ({ ...item, when: ago(addedAt, now) }))}
      />
    ),
    due: (
      <TodaySchedule offers={offers.filter(({ view }) => !invited.has(view.uid)).map(({ view, jobId, company, jobTitle }) => ({ jobId, company, title: jobTitle, invite: view }))} rows={due.map((item) => ({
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
    ),
    sent: <SentChart days={sentDays} />,
    answers: (
      <LatestAnswers answers={rejected.filter((job) => !answering.has(job.id)).map(({ appliedAt, answeredAt, ...job }) => ({ ...job, applied: dayOrNull(appliedAt), answered: dayOf(answeredAt) }))} />
    ),
  };
  const sections: Record<HomeSectionId, ReactNode> = {
    ...alone,
    waiting: (
      <div className={styles.columns}>
        {dueFirst && <div className={styles.due}>{alone.due}</div>}
        <div className={styles.waiting}><WaitingJobs jobs={waiting.map((job) => ({ ...job, link: links.get(job.id) }))} today={today} remind={dayPlus(today, 7)} templates={templates} /></div>
        <div className={styles.numbers}>{side.slice(dueFirst ? 1 : 0).map(({ id }) => <Fragment key={id}>{id in alone && alone[id as keyof typeof alone]}</Fragment>)}</div>
      </div>
    ),
  };

  return (
    <>
      <div className={`topbar page-head ${styles.head}`}>
        <div>
          <h1 className="crumb">Home</h1>
          {/* A phone has room for one of the two beside the title and shows the date itself, so there the streak wins. */}
          <p className={`page-meta ${streak.days > 1 ? 'max-desk:hidden' : ''}`}>{longDate(now)}</p>
          {streak.days > 1 && (
            <p className={styles.streak}>
              {streak.extendedToday ? `Applied ${streak.days} days in a row` : (
                <><span className="max-desk:hidden">Applied </span>{streak.days} days in a row. Send one today<span className="max-desk:hidden"> to keep it</span></>
              )}
            </p>
          )}
        </div>
        {(jobs.length > 0 || waits > 0) && <HomeCustomize layout={layout} />}
      </div>

      <div className={`content ${styles.page}`}>
        {gmailStopped && <GmailHealthRow health={health} />}

        {jobs.length === 0 && !mail.length && <StartGuide />}

        <HomeKept>
          <NewMail replies={emails.map((email) => email.id)} found={hidden.has('found') ? [] : mail.flatMap((app) => app.ids)}>
            {jobs.length > 0 && waits === 0 && !gmailStopped && (
              <UnlessKept>
                <section className={styles.calm} aria-labelledby="calm-h">
                  <h2 id="calm-h">You’re all caught up</h2>
                  <p>{allClosed ? 'Every job on your list is closed. Add the next one when you’re ready.' : 'Nothing needs you right now.'}</p>
                  {allClosed && <Button asChild><Link href="/jobs/new">Add job</Link></Button>}
                </section>
              </UnlessKept>
            )}

            {shown('main').map(({ id }) => <Fragment key={id}>{sections[id]}</Fragment>)}
            {/* Without the waiting list its neighbours stand on their own, after everything else. */}
            {hidden.has('waiting') && <div className={styles.alone}>{side.map(({ id }) => <Fragment key={id}>{sections[id]}</Fragment>)}</div>}

            {unseen.length > 0 && (
              <p className={styles.unseen}>
                Waiting in hidden sections: {unseen.map(([id, count]) => `${HOME_SECTION_LABEL[id]} (${count})`).join(', ')}. Choose Customize to show {unseen.length > 1 ? 'them' : 'it'}.
              </p>
            )}
          </NewMail>
        </HomeKept>

        {health.state === 'never' && <GmailHealthRow health={health} />}
      </div>
      <PageHydration />
    </>
  );
}
