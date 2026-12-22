import { EMAIL_KINDS, kindStatus } from './email-status';
import type { EmailKind } from './email-status';
import type { Status } from './types';

/**
 * One thing waiting for the owner in the mail: a reply to check, or an application found in email.
 * Shared by the server's feed, the extension and the web app's desktop notifications.
 */
export const NOTIFICATION_TYPES = ['reply', 'found'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The email meanings shown to the owner, in the same words as the review card. */
export const NOTIFICATION_KINDS = EMAIL_KINDS;
export type NotificationKind = EmailKind;

export interface NotificationEvent {
  /** A one-way hash of the waiting email, never the Gmail id. */
  id: string;
  type: NotificationType;
  kind: NotificationKind;
  /** The model wasn't sure of the kind. Absent when it was, and from servers before this existed. */
  unsure?: boolean;
  company?: string;
  title?: string;
  jobId?: string;
  /** When the mail arrived, in epoch milliseconds. */
  at: number;
}

export interface NotificationFeed {
  events: NotificationEvent[];
  total: number;
}

/** How many waiting events the endpoint sends at once; `total` still counts them all. */
export const NOTIFICATION_LIMIT = 50;
/** The longest company and title a notification event carries, shared by the schema and the endpoint. */
export const NOTIFICATION_COMPANY_MAX = 200;
export const NOTIFICATION_TITLE_MAX = 300;

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  received: 'Application received',
  interview: 'Interview invitation',
  offer: 'Job offer',
  rejected: 'Rejection',
  unsorted: 'New email',
};

/** The status colour a kind is shown in, derived from the shared suggestion and neutral fallback. */
export const NOTIFICATION_KIND_STATUS: Record<NotificationKind, Status> = Object.fromEntries(
  EMAIL_KINDS.map((kind) => [kind, kindStatus(kind)]),
) as Record<NotificationKind, Status>;

/** An email's reading in words, hedged when the model wasn't sure. The one wording on every surface. */
export function kindLabel({ kind, unsure }: Pick<NotificationEvent, 'kind' | 'unsure'>): string {
  return unsure && kind !== 'unsorted' ? `${NOTIFICATION_KIND_LABEL[kind]}, probably` : NOTIFICATION_KIND_LABEL[kind];
}

/** "Rejection from Acme" style heading for one event, or "Rejection, probably, from Acme". */
export function notificationHeading(event: Pick<NotificationEvent, 'kind' | 'unsure' | 'company'>): string {
  const label = kindLabel(event);
  if (!event.company) return label;
  return `${label}${event.unsure && event.kind !== 'unsorted' ? ',' : ''} from ${event.company}`;
}

/** The role is the body of a one-event notification. */
export function notificationBody(event: Pick<NotificationEvent, 'title' | 'company'>): string {
  return event.title || event.company || '';
}

export function notificationSummaryHeading(count: number): string {
  return count === 1 ? 'New job mail' : `${count} new job emails`;
}

/** One plain sentence for several events that arrived together. */
export function notificationSummary(events: readonly Pick<NotificationEvent, 'type'>[]): string {
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const replies = events.filter((event) => event.type === 'reply').length;
  const found = events.length - replies;
  const parts = [
    replies && `${count(replies, 'reply', 'replies')} to check`,
    found && `${count(found, 'application', 'applications')} found in your email`,
  ].filter(Boolean);
  return `${parts.join(' and ')}.`;
}
