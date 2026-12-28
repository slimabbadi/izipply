import type { Metadata } from 'next';
import { Board } from '@/components/board';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { ago, dayLabel, daysSince, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import { foundApplications } from '@/lib/emails';
import { jobCard, listJobCards } from '@/lib/jobs';
import { isNoResponse } from '@/lib/no-response';
import { QUIET_DAYS, waitingSince } from '@/lib/stages';

/** "Today" in the middle of a sentence. */
const inSentence = (label: string) => label.replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase());

export const metadata: Metadata = { title: 'Jobs' };

export default async function BoardPage() {
  await requireOwner();
  const [list, found] = await Promise.all([listJobCards(db), foundApplications(db)]);
  // Rejections seen in the mail for companies not on the board yet.
  const rejections = found
    .filter((a) => a.status === 'rejected')
    .map((a) => ({
      key: a.key, ids: a.ids, company: a.company, role: a.role, title: a.role, subject: a.subject, text: a.subjects,
      status: a.status, source: 'Email', receivedAt: a.last.getTime(), updatedAt: a.last.getTime(),
      hasReplies: true, disputed: a.disputed, when: ago(a.last),
    }));
  // An application with no answer past the follow-up threshold says so, as Today does.
  const jobs = list.map((j) => {
    const closed = isNoResponse(j);
    const waited = !closed && j.status === 'applied' && j.appliedAt ? daysSince(j.appliedAt) : 0;
    // The card still counts from the day it was sent; a follow-up only resets when it needs another.
    const quiet = waited > 0 && j.appliedAt !== null && daysSince(waitingSince(j.appliedAt, j.followedUpAt)) >= QUIET_DAYS;
    return {
      ...jobCard(j), when: closed && j.noResponseAt ? ago(j.noResponseAt)
        // A job in conversation says its next step: the interview ahead.
        : j.status === 'interviewing' && j.interviewDay ? `Interview ${inSentence(dayLabel(j.interviewDay))}`
        : quiet ? `${waited} days waiting` : ago(j.appliedAt ?? j.createdAt), quiet,
      appliedWhen: j.appliedAt ? ago(j.appliedAt) : '', activityWhen: ago(j.updatedAt),
    };
  });
  return (
    <>
      <Board jobs={jobs} rejections={rejections} timeZone={timeZone} />
      <PageHydration />
    </>
  );
}
