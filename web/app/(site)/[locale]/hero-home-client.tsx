'use client';

import { useRef, useState } from 'react';
import { DemoLinkGuard } from '@/components/demo-link-guard';
import { NoticeProvider, useNotice } from '@/components/notice';
import { ReplyList, type ReplyListActions } from '@/components/reply-list';
import { TodaySchedule } from '@/components/today-schedule';
import type { AcceptedReply } from '@/lib/bulk';
import type { WaitlistLocale } from '@/lib/waitlist';
import type { Status } from '@shared/types';
import type { HeroFixtures } from './hero-fixtures';

type Emails = HeroFixtures['emails'];
type Decision = { emailId: string; jobId: string; status: Status | null };

/**
 * The interactive hero: the real Home widgets from web/components, given made-up props shaped like
 * the server's and local actions that resolve without touching the network.
 */
export function HeroHomeClient({ locale, fixtures }: { locale: WaitlistLocale; fixtures: HeroFixtures }) {
  return (
    <NoticeProvider>
      <HeroHomeBody locale={locale} fixtures={fixtures} />
    </NoticeProvider>
  );
}

function HeroHomeBody({ locale, fixtures }: { locale: WaitlistLocale; fixtures: HeroFixtures }) {
  const home = useRef<HTMLDivElement>(null);
  const [emails, setEmails] = useState<Emails>(fixtures.emails);
  const show = useNotice();
  const jobById = new Map(fixtures.jobs.map((job) => [job.id, job]));
  const newerFirst = (list: Emails) => [...list].sort((a, b) => b.receivedAt - a.receivedAt);
  const restore = (ids: string[]) => {
    setEmails((current) => newerFirst([
      ...current,
      ...fixtures.emails.filter((email) => ids.includes(email.id) && !current.some((item) => item.id === email.id)),
    ]));
  };

  const actions: Partial<ReplyListActions> = {
    acceptEmail: async (emailId, jobId, status) => {
      const job = jobById.get(jobId);
      const changed = !!status && !!job && job.status !== status;
      setEmails((current) => current.filter((email) => email.id !== emailId));
      show(`1 reply accepted${changed ? ', 1 status changed' : ''}.`);
    },
    ignoreEmails: async (emailIds) => {
      setEmails((current) => current.filter((email) => !emailIds.includes(email.id)));
      return { ignored: emailIds };
    },
    restoreIgnored: async (emailIds) => {
      restore(emailIds);
      return { restored: emailIds.length };
    },
    acceptReplies: async (items) => {
      const decisions = Array.isArray(items) ? items as Decision[] : [];
      const ids = decisions.map((item) => item.emailId);
      setEmails((current) => current.filter((email) => !ids.includes(email.id)));
      const accepted: AcceptedReply[] = decisions.map((item) => {
        const job = jobById.get(item.jobId);
        const moved = item.status && job && job.status !== item.status
          ? { id: item.jobId, from: job.status, to: item.status, appliedAt: null, eventId: `hero-${item.emailId}`, updatedAt: 0 }
          : null;
        return { emailId: item.emailId, jobId: item.jobId, previousJobId: null, moved };
      });
      return { accepted };
    },
    undoAcceptedReplies: async (items) => {
      const accepted = Array.isArray(items) ? items as AcceptedReply[] : [];
      const ids = accepted.map((item) => item.emailId);
      restore(ids);
      return { restored: ids.length };
    },
  };

  return (
    <div className="lp-real-home" ref={home}>
      <div className="topbar page-head">
        <div>
          <p className="crumb">Home</p>
          <p className="page-meta">{locale === 'de' ? 'Montag, 5. Januar' : 'Monday, 5 January'}</p>
        </div>
      </div>
      <div className="content">
        <ReplyList
          emails={emails}
          jobs={fixtures.jobs}
          timeZone="UTC"
          mailbox=""
          actions={actions}
          compact={false}
          syncView={false}
        />
        <TodaySchedule today="2026-01-05" rows={fixtures.schedule} compact={false} />
      </div>
      <DemoLinkGuard scope={home} />
    </div>
  );
}
