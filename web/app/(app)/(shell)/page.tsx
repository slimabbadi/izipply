import type { Metadata } from 'next';
import Link from 'next/link';
import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { isUnsure, settledKind } from '@shared/email-status';
import { STATUS_LABEL, STATUSES } from '@shared/types';
import { Icon } from '@shared-ui/icons';
import { FoldAll } from '@/components/bulk';
import { GmailHealthPanel } from '@/components/gmail-health';
import { PageHydration } from '@/components/hydration-mark';
import { HomeCustomize } from '@/components/home-customize';
import { HomeEvents } from '@/components/home-events';
import { McpProposals } from '@/components/mcp-proposals';
import { FoundApplications } from '@/components/found-applications';
import { TodayJobs } from '@/components/today-jobs';
import { ReplyList } from '@/components/reply-list';
import { WhatsNew } from '@/components/whats-new';
import { requireOwner } from '@/lib/auth';
import { ACTIVITY_LABEL } from '@/lib/activity-kind';
import { dueActivities } from '@/lib/activities';
import { analytics, defaultRange as analyticsRange } from '@/lib/analytics';
import { percent } from '@/lib/analytics-format';
import { calendarItems } from '@/lib/calendar';
import { endOfMonth } from '@/lib/calendar-view';
import { ago, agoInline, dayLabel, dayOf, dayPlus, daysSince, isThisWeek, longDate, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import { effortRows } from '@/lib/efforts';
import { contradicts, foundApplications, ignoredApplications, pendingEmails, replyStatusSuggestions } from '@/lib/emails';
import { gmailHealth, gmailHealthRow } from '@/lib/gmail-account';
import { groupHomeEvents, homeWidgetSpans } from '@/lib/home-layout';
import type { HomeWidgetId } from '@/lib/home-layout';
import { applicationStreak, homeLayout, recentEvents } from '@/lib/home';
import { invitationViewsForMessages } from '@/lib/invitations';
import { jobCard, listJobCards } from '@/lib/jobs';
import { jobBasics } from '@/lib/job-basics';
import { pendingProposals } from '@/lib/mcp/proposals';
import { settingsTabHref } from '@/lib/settings-tabs';
import { isClosed, QUIET_DAYS, todayGroup } from '@/lib/stages';
import { isNoResponse } from '@/lib/no-response';
import { trashCount } from '@/lib/purge-jobs';
import { StartGuide } from '@/components/start-guide';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TodaySchedule } from '@/components/today-schedule';
import styles from './home.module.css';

export const metadata: Metadata = { title: 'Home' };

const NEEDS_YOU_FIRST = new Set<HomeWidgetId>(['replies', 'suggestions', 'schedule']);

export default async function Home() {
  await requireOwner();
  const now = new Date();
  const todayDay = dayOf(now);
  const monthRange = { from: `${todayDay.slice(0, 7)}-01`, to: endOfMonth(todayDay) };
  const [jobs, emails, found, account, due, proposals, layout, analyticsData, upcoming, efforts, trashed, ignored, streak] = await Promise.all([
    listJobCards(db),
    pendingEmails(db),
    foundApplications(db),
    gmailHealthRow(db),
    dueActivities(db),
    pendingProposals(db),
    homeLayout(db),
    analytics(db, analyticsRange(now)),
    calendarItems(db, { from: todayDay, to: dayPlus(todayDay, 7) }, now),
    effortRows(db, monthRange),
    trashCount(db),
    ignoredApplications(db),
    applicationStreak(db, now),
  ]);
  const mailbox = account?.email ?? '';
  // What the worker last recorded, so the line below never claims more than happened.
  const health = gmailHealth(account, now);
  const invites = await invitationViewsForMessages(db, emails.map((email) => email.id), now);
  const events = await recentEvents(db, layout.range, now);
  const eventGroups = groupHomeEvents(events, todayDay);
  const sent = jobs.flatMap((j) => (j.appliedAt ? [j.appliedAt] : []));
  const thisWeek = sent.filter((d) => isThisWeek(d)).length;
  const today = sent.filter((d) => daysSince(d) === 0).length;

  const interviewing = jobs.filter((j) => j.status === 'interviewing' || j.status === 'offer');
  const waiting = jobs.filter((j) => j.status === 'applied' && j.appliedAt && !isNoResponse(j));
  const toSend = jobs.filter((j) => j.status === 'saved' || j.status === 'filled');
  const quiet = waiting.filter((j) => j.appliedAt && daysSince(j.appliedAt) >= QUIET_DAYS).length;
  const cards = jobs.map(jobCard);
  const waitingIds = new Set(waiting.map((j) => j.id));
  const replySuggestions = replyStatusSuggestions(emails.filter((e) => e.jobId !== null && waitingIds.has(e.jobId)));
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
        id: e.id, kind: settledKind(e), unsure: isUnsure(e.confidence), when: ago(e.receivedAt),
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

  // The lead card's one primary action jumps to the section behind the headline, when Home shows it.
  const leadFor: { when: number; widget: HomeWidgetId; href: string; action: string; note: string }[] = [
    { when: emails.length, widget: 'replies', href: '#replies', action: 'Review replies', note: 'Nothing changes on a job until you confirm it.' },
    { when: proposals.length, widget: 'suggestions', href: '#suggestions', action: 'Review suggestions', note: 'Each suggestion waits for your answer before anything changes.' },
    { when: quiet, widget: 'waiting', href: '#waiting', action: 'See who to follow up', note: `No answer for ${QUIET_DAYS} days or more. A follow-up may help.` },
    { when: found.length, widget: 'found', href: '#found', action: 'Review found applications', note: 'Add them to your board or set them aside.' },
    { when: replied, widget: 'waiting', href: '#replied', action: 'See new replies', note: 'Open the job to read what arrived.' },
  ];
  const leadCase = leadFor.find((c) => c.when > 0);
  const overdue = due.filter((a) => a.day < todayDay);
  const overdueText = overdue.length
    ? `${overdue.length} overdue ${overdue.every((a) => a.kind === 'follow-up')
      ? (overdue.length === 1 ? 'follow-up' : 'follow-ups')
      : (overdue.length === 1 ? 'item' : 'items')}`
    : null;

  const stats = [
    { label: 'In conversation', value: interviewing.length, href: '#talking' },
    { label: 'Waiting to hear', value: waiting.length, href: '#waiting' },
    { label: `Quiet for ${QUIET_DAYS}+ days`, value: quiet, loud: quiet > 0, href: '#waiting' },
    { label: 'Sent this week', value: thisWeek, note: today ? `${today} today` : undefined },
  ];

  const hasTodayJobs = waiting.length > 0 || interviewing.length > 0 || toSend.length > 0 || replied > 0;
  const thisWeekSent = analyticsData.weeks.at(-1)?.count ?? 0;
  const lastWeekSent = analyticsData.weeks.at(-2)?.count ?? 0;
  const effortApplications = efforts.filter((row) => row.type === 'job').length;
  const effortOwn = efforts.length - effortApplications;
  const month = todayDay.slice(0, 7);

  const panelHead = (id: string, title: string, href: string, link: string) => (
    <header className={styles.head}>
      <h2 id={`${id}-h`} className={styles.title}>{title}</h2>
      <Link href={href} className={styles.link}>{link}</Link>
    </header>
  );

  const widgetTitle = (id: string, title: string) => (
    <h2 id={`${id}-h`} className={styles.title}>{title}</h2>
  );

  const emptyWidget = (id: string, title: string, text: ReactNode, href: string, link: string) => (
    <section className="panel" aria-labelledby={`${id}-h`}>
      {widgetTitle(id, title)}
      <div className="empty">
        <p>{text}</p>
        <Link href={href} className="btn">{link}</Link>
      </div>
    </section>
  );

  const widget = (id: HomeWidgetId): ReactNode => {
    if (id === 'waiting') {
      return hasTodayJobs ? (
        <TodayJobs jobs={cards} timeZone={timeZone} replySuggestions={replySuggestions} />
      ) : emptyWidget(
        'waiting',
        'Waiting to hear',
        jobs.length === 0
          ? 'No jobs on your board yet. Add your first one to start tracking.'
          : 'Nothing is waiting to hear right now. Add the next application or open the board.',
        '/jobs/new',
        'Add job',
      );
    }
    if (id === 'replies') {
      return emails.length > 0 ? (
        <ReplyList
          mailbox={mailbox}
          emails={emails.map((e) => ({
            id: e.id,
            from: e.from,
            subject: e.subject,
            excerpt: e.excerpt,
            kind: e.kind,
            invited: e.invited,
            jobId: e.jobId,
            unsure: isUnsure(e.confidence),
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
      ) : emptyWidget(
        'replies',
        'Replies to check',
        'No replies are waiting for your check. Connect Gmail or adjust your watch phrases in Settings so new mail shows up here.',
        `${settingsTabHref('connection')}#gmail-h`,
        'Gmail settings',
      );
    }
    if (id === 'suggestions') {
      return proposals.length > 0 ? (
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
      ) : emptyWidget(
        'suggestions',
        'Agent suggestions',
        'No agent suggestions are waiting for your review. Connect an MCP client in Settings to let it suggest changes.',
        `${settingsTabHref('connection')}#devices-h`,
        'Open Settings',
      );
    }
    if (id === 'found') {
      return found.length > 0 ? (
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
            inviteDisagrees: f.inviteDisagrees,
            last: agoInline(f.last),
          }))}
        />
      ) : emptyWidget(
        'found',
        'Found in your email',
        'No applications were found in your mail. Connect Gmail to let izipply find past applications.',
        `${settingsTabHref('connection')}#gmail-h`,
        'Gmail settings',
      );
    }
    if (id === 'schedule') {
      return due.length > 0 ? (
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
      ) : emptyWidget(
        'schedule',
        'Schedule',
        'Nothing is due in the next 7 days. Open a job to schedule a follow-up, deadline or interview.',
        '/board',
        'Open the board',
      );
    }
    if (id === 'gmail') return <GmailHealthPanel health={health} />;
    if (id === 'analytics') {
      return (
        <section className="panel" aria-labelledby="analytics-h">
          {panelHead('analytics', 'Analytics', '/analytics', 'Open Analytics')}
          {analyticsData.sent === 0 ? (
            <div className="empty">
              <p>No applications sent in the last 12 weeks. Add a job or pick a longer range in Analytics.</p>
              <Link href="/analytics" className="btn">Open Analytics</Link>
            </div>
          ) : (
            <dl className={styles.figures}>
              <div>
                <dt>Sent this week</dt>
                <dd>{thisWeekSent}<span>{lastWeekSent} last week</span></dd>
              </div>
              <div>
                <dt>Response share</dt>
                <dd>{percent(analyticsData.heard, analyticsData.sent)}<span>{analyticsData.heard} of {analyticsData.sent}</span></dd>
              </div>
            </dl>
          )}
        </section>
      );
    }
    if (id === 'calendar') {
      return (
        <section className="panel" aria-labelledby="calendar-h">
          {panelHead('calendar', 'Upcoming calendar', '/calendar', 'Open Calendar')}
          {upcoming.length === 0 ? (
            <div className="empty">
              <p>Nothing is on your calendar in the next 7 days. Open Calendar to add an entry or schedule something on a job.</p>
              <Link href="/calendar" className="btn">Open Calendar</Link>
            </div>
          ) : (
            <ul className="list">
              {upcoming.map((item) => {
                const when = `${dayLabel(item.day, now)}${item.time ? ` · ${item.time}` : ''}`;
                const href = item.jobId ? `/jobs/${item.jobId}` : `/calendar?view=list&date=${item.day}`;
                return (
                  <li key={item.key}>
                    <Link href={href} className="line">
                      <span className="who">
                        <strong>{item.title}</strong>
                        {item.jobName && <span>{item.jobName}</span>}
                      </span>
                      <time className="when" dateTime={item.day}>{when}</time>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      );
    }
    if (id === 'efforts') {
      return (
        <section className="panel" aria-labelledby="efforts-h">
          {panelHead('efforts', 'Proof of efforts', `/analytics/efforts?month=${month}`, 'Open Proof of efforts')}
          {efforts.length === 0 ? (
            <div className="empty">
              <p>No applications or own records this month yet. Add an entry on Proof of efforts.</p>
              <Link href={`/analytics/efforts?month=${month}`} className="btn">Open Proof of efforts</Link>
            </div>
          ) : (
            <dl className={styles.figures}>
              <div>
                <dt>This month</dt>
                <dd>{efforts.length}<span>{efforts.length === 1 ? 'entry' : 'entries'}</span></dd>
              </div>
              <div>
                <dt>Breakdown</dt>
                <dd className={styles.smallValue}>{effortApplications} {effortApplications === 1 ? 'application' : 'applications'}<span>{effortOwn} own {effortOwn === 1 ? 'record' : 'records'}</span></dd>
              </div>
            </dl>
          )}
        </section>
      );
    }
    if (id === 'board') {
      const counts = STATUSES.map((status) => ({ status, count: jobs.filter((job) => job.status === status).length }));
      return (
        <section className="panel" aria-labelledby="board-h">
          {panelHead('board', 'Board counts', '/board', 'Open the board')}
          {jobs.length === 0 ? (
            <div className="empty">
              <p>No jobs on the board yet. Add a job to see counts by status here.</p>
              <Link href="/jobs/new" className="btn">Add job</Link>
            </div>
          ) : (
            <ul className={styles.counts}>
              {counts.map(({ status, count }) => (
                <li key={status}>
                  <Link href={`/board?status=${status}`}>
                    <span className={`status s-${status}`}>{STATUS_LABEL[status]}</span>
                    <span className="count">{count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    }
    if (id === 'trash') {
      if (trashed === 0 && ignored.length === 0) return null;
      return (
        <section className="panel" aria-labelledby="trash-h">
          <h2 id="trash-h" className={styles.title}>Trash and ignored mail</h2>
          <ul className="list">
            {trashed > 0 && (
              <li>
                <Link href="/trash" className="line">
                  <span className="who">
                    <strong>Trash</strong>
                    <span>{trashed} deleted {trashed === 1 ? 'job' : 'jobs'}</span>
                  </span>
                  <span className="when">Open</span>
                </Link>
              </li>
            )}
            {ignored.length > 0 && (
              <li>
                <Link href={`${settingsTabHref('data')}#ignored-h`} className="line">
                  <span className="who">
                    <strong>Ignored mail</strong>
                    <span>{ignored.length} {ignored.length === 1 ? 'application' : 'applications'} set aside</span>
                  </span>
                  <span className="when">Open</span>
                </Link>
              </li>
            )}
          </ul>
        </section>
      );
    }
    if (id === 'events') return <HomeEvents range={layout.range} groups={eventGroups} />;
    return null;
  };

  const rendered = layout.widgets.flatMap((setting) => {
    if (!setting.on) return [];
    const content = widget(setting.id);
    return content ? [{ id: setting.id, content }] : [];
  });
  const spans = homeWidgetSpans(rendered.map(({ id }) => id));
  const spanClass = { wide: styles.wide, third: styles.third, half: styles.half } as const;
  const widgetClass = (id: HomeWidgetId) => {
    const placement = spans.get(id) ?? { span: 'wide' as const, narrowFull: false };
    return `${spanClass[placement.span]}${placement.narrowFull ? ` ${styles.narrowFull}` : ''}`;
  };

  const shown = new Set(rendered.map(({ id }) => id));
  // With nothing to act on, adding the next job is the one primary action, unless the closed-list prompt below offers it.
  const closedPrompt = allClosed && !emails.length && !found.length && !proposals.length && !replied;
  const leadAction = leadCase
    ? (shown.has(leadCase.widget) ? leadCase : null)
    : jobs.length > 0 && !closedPrompt ? { href: '/jobs/new', action: 'Add job' } : null;
  const overdueLink = overdueText !== null && shown.has('schedule');
  // The stat strip follows what needs the owner first (replies, suggestions, schedule), as in the approved design.
  const leading = rendered.findIndex(({ id }) => !NEEDS_YOU_FIRST.has(id));
  const statsBefore = leading === -1 ? rendered.length : leading;
  const statStrip = jobs.length > 0 && (
    <dl className={`stats ${styles.wide}`} aria-label="This week">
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
  );

  return (
    <>
      <div className="topbar page-head">
        <div>
          <h1 className="crumb">Home</h1>
          <p className="page-meta">{longDate(now)}</p>
          {streak.days > 0 && (
            <p className={styles.streak}>
              <Icon name="calendar" size={14} />
              <span>
                <strong>{streak.days} {streak.days === 1 ? 'day' : 'days'}</strong>
                {streak.extendedToday ? ' in a row' : ', send one today to keep it'}
              </span>
            </p>
          )}
        </div>
        <div className="topbar-actions">
          <FoldAll scope="today" ids={sections} />
          <HomeCustomize layout={layout} />
        </div>
      </div>

      <div className="content">
        <Card asChild className="lede flex flex-wrap items-center justify-between gap-x-5 gap-y-3 p-5">
          <section aria-labelledby="lead-h">
            <div className="grid min-w-0 gap-1">
              <h2 id="lead-h" className="headline">{headline}</h2>
              {leadCase ? <p className="text-text-2">{leadCase.note}</p> : jobs.length > 0 && <p className="text-text-2">Nothing needs you right now.</p>}
            </div>
            {(leadAction || overdueLink) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {overdueLink && <a href="#schedule" className={styles.link}>{overdueText}</a>}
                {leadAction && <Button asChild variant="primary"><a href={leadAction.href}>{leadAction.action}</a></Button>}
              </div>
            )}
          </section>
        </Card>

        <WhatsNew replies={news.replies} found={news.found} />

        {jobs.length === 0 && !found.length && <StartGuide />}

        {closedPrompt && (
          <section className="empty">
            <p>Every job on your list is closed. Add the next one, or look back at the board.</p>
            <div className="row">
              <Link href="/jobs/new" className="btn primary"><Icon name="plus" />Add job</Link>
              <Link href="/board" className="btn">Open the board</Link>
            </div>
          </section>
        )}

        <div className={styles.grid}>
          {rendered.map(({ id, content }, index) => (
            <Fragment key={id}>
              {index === statsBefore && statStrip}
              <div className={widgetClass(id)} data-widget={id}>
                {content}
              </div>
            </Fragment>
          ))}
          {statsBefore === rendered.length && statStrip}
        </div>
      </div>
      <PageHydration />
    </>
  );
}
