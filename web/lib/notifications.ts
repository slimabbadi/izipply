import { and, asc, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { isUnsure, settledKind } from '@shared/email-status';
import type { NotificationEvent, NotificationFeed } from '@shared/notifications';
import {
  NOTIFICATION_COMPANY_MAX, NOTIFICATION_LIMIT, NOTIFICATION_TITLE_MAX,
} from '@shared/notifications';
import type { Db } from './db';
import { emails, jobs } from './db/schema';
import { groupFoundEmails } from './emails';
import { eventKey } from './whats-new';

/** Shortens a name to the schema's limit by code point, so a long one never breaks the whole feed. */
const shorten = (value: string, max: number) => Array.from(value).slice(0, max).join('');

/**
 * What waits for the owner in the mail, as Today shows it: replies to check and applications found in
 * email. Pending replies whose job is in Trash are left out. Only the fields a notification needs are
 * read, so no subject, sender, excerpt or body reaches the response.
 */
export async function waitingNotifications(db: Db): Promise<NotificationFeed> {
  const replies = await db.select({
    id: emails.id,
    kind: emails.kind,
    invited: emails.invited,
    confidence: emails.confidence,
    receivedAt: emails.receivedAt,
    jobId: jobs.id,
    company: jobs.company,
    title: jobs.title,
  }).from(emails)
    .leftJoin(jobs, and(eq(jobs.id, emails.jobId), isNull(jobs.deletedAt)))
    .where(and(eq(emails.state, 'pending'), or(isNull(emails.jobId), isNotNull(jobs.id))))
    .orderBy(desc(emails.receivedAt), desc(emails.id));

  const found = await db.select({
    id: emails.id,
    company: emails.company,
    role: emails.role,
    kind: emails.kind,
    invited: emails.invited,
    receivedAt: emails.receivedAt,
  }).from(emails).where(eq(emails.state, 'found')).orderBy(asc(emails.receivedAt), asc(emails.id));

  const replyEvents: NotificationEvent[] = replies.map((email) => ({
    id: eventKey(email.id),
    type: 'reply',
    kind: settledKind(email),
    ...(isUnsure(email.confidence) ? { unsure: true } : {}),
    ...(email.jobId ? {
      jobId: email.jobId,
      company: shorten(email.company ?? '', NOTIFICATION_COMPANY_MAX),
      title: shorten(email.title ?? '', NOTIFICATION_TITLE_MAX),
    } : {}),
    at: email.receivedAt.getTime(),
  }));

  const foundEvents: NotificationEvent[] = groupFoundEmails(found).map((group) => {
    const deciding = group.ids[group.ids.length - 1]!;
    return {
      id: eventKey(deciding),
      type: 'found',
      kind: group.kind,
      ...(group.company ? { company: shorten(group.company, NOTIFICATION_COMPANY_MAX) } : {}),
      ...(group.role ? { title: shorten(group.role, NOTIFICATION_TITLE_MAX) } : {}),
      at: group.last.getTime(),
    };
  });

  const events = [...replyEvents, ...foundEvents].sort((a, b) =>
    b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { events: events.slice(0, NOTIFICATION_LIMIT), total: events.length };
}
