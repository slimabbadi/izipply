import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@shared-ui/icons';
import { FoldAll } from '@/components/bulk';
import { GmailHealthPanel } from '@/components/gmail-health';
import { McpProposals } from '@/components/mcp-proposals';
import { FoundApplications } from '@/components/found-applications';
import { TodayJobs } from '@/components/today-jobs';
import { ReplyList } from '@/components/reply-list';
import { WhatsNew } from '@/components/whats-new';
import { requireOwner } from '@/lib/auth';
import { ACTIVITY_LABEL } from '@/lib/activity-kind';
import { dueActivities } from '@/lib/activities';
import { ago, agoInline, dayLabel, dayOf, daysSince, isThisWeek, longDate, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import { contradicts, foundApplications, pendingEmails } from '@/lib/emails';
import { gmailHealth, gmailHealthRow } from '@/lib/gmail-account';
import { invitationViewsForMessages } from '@/lib/invitations';
import { jobCard, listJobCards } from '@/lib/jobs';
import { jobBasics } from '@/lib/job-basics';
import { pendingProposals } from '@/lib/mcp/proposals';
import { settingsTabHref } from '@/lib/settings-tabs';
import { isClosed, QUIET_DAYS, todayGroup } from '@/lib/stages';
import { isNoResponse } from '@/lib/no-response';
import { ExtensionLink } from '@/components/extension-link';
import { TodaySchedule } from '@/components/today-schedule';

export const metadata: Metadata = { title: 'Today' };

export default async function Today() {
  await requireOwner();
  const now = new Date();
  const [jobs, emails, found, account, due, proposals] = await Promise.all([
    listJobCards(db),
    pendingEmails(db),
    foundApplications(db),
    gmailHealthRow(db),
    dueActivities(db),
    pendingProposals(db),
  ]);
  const mailbox = account?.email ?? '';
  // What the worker last recorded, so the line below never claims more than happened.
  const health = gmailHealth(account, now);
  const invites = await invitationViewsForMessages(db, emails.map((email) => email.id), now);
  const todayDay = dayOf(now);
  const sent = jobs.flatMap((j) => (j.appliedAt ? [j.appliedAt] : []));
  const thisWeek = sent.filter((d) => isThisWeek(d)).length;
  const today = sent.filter((d) => daysSince(d) === 0).length;

  const interviewing = jobs.filter((j) => j.status === 'interviewing' || j.status === 'offer');
  const waiting = jobs.filter((j) => j.status === 'applied' && j.appliedAt && !isNoResponse(j));
  const toSend = jobs.filter((j) => j.status === 'saved' || j.status === 'filled');
  const quiet = waiting.filter((j) => j.appliedAt && daysSince(j.appliedAt) >= QUIET_DAYS).length;
  const cards = jobs.map(jobCard);
  // Jobs no stage list holds, such as a rejected one, that have a reply the owner has not seen.
  const replied = cards.filter((j) => todayGroup(j) === 'replied').length;
  const choices = cards.map((j) => ({
    id: j.id, label: [j.company, j.title].filter(Boolean).join(', '), status: j.status,
    company: j.company, title: j.title, location: j.location, notes: j.notes,
    basics: jobBasics({ ...j, lastReplyAt: j.receivedAt }, now),
  }));

  // What arrived, as the owner names it: the job a reply is for, else the subject. Mail bodies stay out.
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  // The panel's own row already says when the reply arrived, so its base line keeps the applied date.
  const basicsFor = (j: (typeof jobs)[number]) => jobBasics({
    company: j.company, title: j.title, status: j.status, appliedAt: j.appliedAt, noResponseAt: j.noResponseAt,
  }, now);
  const news = {
    replies: emails.map((e) => {
      const job = e.jobId ? jobById.get(e.jobId) : undefined;
      const company = job?.company || e.company;
      const role = job ? job.title : e.role;
      return {
        id: e.id, kind: e.kind, when: ago(e.receivedAt),
        label: [company, role].filter(Boolean).join(', ') || e.subject || 'No subject',
        basics: job ? basicsFor(job) : company || role ? jobBasics({ company, title: role }) : null,
      };
    }),
    found: found.map((f) => ({
      key: f.key, ids: f.ids, status: f.status, when: ago(f.last),
      subject: f.subject || 'Found in your email',
      basics: jobBasics({ company: f.company, title: f.role, status: f.status }),
    })),
  };

  // The sections on the page, for folding them all at once.
  const sections = [
    emails.length && 'replies',
    proposals.length && 'suggestions',
    found.length && 'found',
    due.length && 'schedule',
    replied && 'replied',
    waiting.length && 'waiting',
    interviewing.length && 'talking',
    toSend.length && 'unsent',
  ].filter((id): id is string => !!id);

  const allClosed = jobs.length > 0 && jobs.every((j) => isClosed(j.status) || isNoResponse(j));
  const headline = emails.length
    ? `${emails.length} ${emails.length === 1 ? 'reply' : 'replies'} to check`
    : proposals.length
      ? `${proposals.length} agent ${proposals.length === 1 ? 'suggestion' : 'suggestions'} to review`
      : quiet
        ? `${quiet} ${quiet === 1 ? 'application has' : 'applications have'} gone quiet`
        : found.length
          ? `${found.length} ${found.length === 1 ? 'application' : 'applications'} found in your email to review`
          : replied
            ? `${replied} ${replied === 1 ? 'job has' : 'jobs have'} a new reply`
            : jobs.length
              ? 'You’re all caught up'
              : 'Start your job list';

  const stats = [
    { label: 'In conversation', value: interviewing.length, href: '#talking' },
    { label: 'Waiting to hear', value: waiting.length, href: '#waiting' },
    { label: `Quiet for ${QUIET_DAYS}+ days`, value: quiet, loud: quiet > 0, href: '#waiting' },
    { label: 'Sent this week', value: thisWeek, note: today ? `${today} today` : undefined },
  ];

  return (
    <>
      <div className="topbar page-head">
        <div>
          <h1 className="crumb">Today</h1>
          <p className="page-meta">{longDate(now)}</p>
        </div>
        <div className="topbar-actions">
          <FoldAll scope="today" ids={sections} />
        </div>
      </div>

      <div className="content">
        <header className="lede">
          <h2 className="headline">{headline}</h2>
          {jobs.length > 0 && (
            <dl className="stats">
              {stats.map((s) => (
                <div key={s.label} className="stat">
                  <dt>{s.href && s.value ? <a href={s.href} className="stat-link">{s.label}</a> : s.label}</dt>
                  <dd data-loud={s.loud || undefined}>
                    {s.value}
                    {s.note && <span>{s.note}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </header>

        <WhatsNew replies={news.replies} found={news.found} />

        {jobs.length === 0 && !found.length && (
          <section className="empty">
            <p>Bring over the jobs you track <ExtensionLink>in the extension</ExtensionLink>, or add your first one.</p>
            <div className="row">
              <Link href={settingsTabHref('data')} className="btn primary"><Icon name="upload" />Import a backup</Link>
              <Link href="/jobs/new" className="btn"><Icon name="plus" />Add job</Link>
            </div>
          </section>
        )}

        {allClosed && !emails.length && !found.length && !proposals.length && !replied && (
          <section className="empty">
            <p>Every job on your list is closed. Add the next one, or look back at the board.</p>
            <div className="row">
              <Link href="/jobs/new" className="btn primary"><Icon name="plus" />Add job</Link>
              <Link href="/board" className="btn">Open the board</Link>
            </div>
          </section>
        )}

        {emails.length > 0 && (
          <ReplyList
            mailbox={mailbox}
            emails={emails.map((e) => ({
              id: e.id,
              from: e.from,
              subject: e.subject,
              excerpt: e.excerpt,
              kind: e.kind,
              jobId: e.jobId,
              unsure: e.confidence !== null && e.confidence < 0.75,
              reason: e.reason,
              contradicts: contradicts(e) ? { kind: e.wordsKind!, phrase: e.phrase } : null,
              when: ago(e.receivedAt),
              receivedAt: e.receivedAt.getTime(), company: e.company, title: e.role,
              partial: e.partial,
              invites: invites.get(e.id) ?? [],
            }))}
            jobs={choices}
            timeZone={timeZone}
          />
        )}

        {proposals.length > 0 && (
          <McpProposals
            proposals={proposals.map(({ createdAt, ...p }) => ({
              ...p,
              when: ago(createdAt),
              basics: jobBasics({
                company: p.company, title: p.title, status: p.status, appliedAt: p.appliedAt,
                noResponseAt: p.jobId ? jobById.get(p.jobId)?.noResponseAt : null,
                lastReplyAt: p.jobId ? jobById.get(p.jobId)?.latestEmail : null,
              }, now),
            }))}
          />
        )}

        {found.length > 0 && (
          <FoundApplications
            timeZone={timeZone}
            mailbox={mailbox}
            found={found.map((f) => ({
              key: f.key,
              company: f.company,
              role: f.role,
              status: f.status,
              ids: f.ids,
              subject: f.subject,
              text: f.subjects,
              receivedAt: f.last.getTime(),
              disputed: f.disputed,
              last: agoInline(f.last),
            }))}
          />
        )}

        <TodaySchedule
          today={todayDay}
          rows={due.map((a) => ({
            id: a.id,
            jobId: a.jobId,
            day: a.day,
            over: a.day < todayDay,
            label: a.time ? `${ACTIVITY_LABEL[a.kind]} at ${a.time}` : ACTIVITY_LABEL[a.kind],
            job: [a.company, a.title].filter(Boolean).join(', ') || 'Unknown company',
            notes: a.notes,
            when: dayLabel(a.day, now),
          }))}
        />

        {(waiting.length > 0 || interviewing.length > 0 || toSend.length > 0 || replied > 0) && (
          <TodayJobs jobs={cards} timeZone={timeZone} />
        )}

        {/* With no jobs left too: a refused connection still needs its way back. */}
        <GmailHealthPanel health={health} />
      </div>
    </>
  );
}
