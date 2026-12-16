import type { Status } from './types';

/**
 * One thing waiting for the owner in the mail: a reply to check, or an application found in email.
 * Shared by the server's feed, the extension and the web app's desktop notifications.
 */
export const NOTIFICATION_TYPES = ['reply', 'found'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The email meanings shown to the owner, in the same words as the review card. */
export const NOTIFICATION_KINDS = ['received', 'interview', 'offer', 'rejected', 'unsorted'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationEvent {
  /** A one-way hash of the waiting email, never the Gmail id. */
  id: string;
  type: NotificationType;
  kind: NotificationKind;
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

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  received: 'Application received',
  interview: 'Interview invitation',
  offer: 'Job offer',
  rejected: 'Rejection',
  unsorted: 'New email',
};

/** The status colour a kind is shown in, as the review card maps it. */
export const NOTIFICATION_KIND_STATUS: Record<NotificationKind, Status> = {
  received: 'applied',
  interview: 'interviewing',
  offer: 'offer',
  rejected: 'rejected',
  unsorted: 'saved',
};

/** "Rejection from Acme" style heading for one event. */
export function notificationHeading(event: Pick<NotificationEvent, 'kind' | 'company'>): string {
  const label = NOTIFICATION_KIND_LABEL[event.kind];
  if (!event.company) return label;
  if (event.kind === 'received') return `Application received from ${event.company}`;
  if (event.kind === 'unsorted') return `New email from ${event.company}`;
  return `${label} from ${event.company}`;
}

/** The role is the body of a one-event notification. */
export function notificationBody(event: Pick<NotificationEvent, 'title' | 'company'>): string {
  return event.title || event.company || '';
}
