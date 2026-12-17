import type { Status } from './types';

/**
 * The five readings a job email can get, shared by the server, the extension and the web app.
 * Adding a kind here is a deliberate change: the suggestion table below must decide its status.
 */
export const EMAIL_KINDS = ['received', 'interview', 'offer', 'rejected', 'unsorted'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/**
 * The job status an email's reading suggests, or null when it suggests none (unsorted). A
 * suggestion only: the owner confirms every status change. This is not a colour table.
 */
export const SUGGESTED_STATUS: Record<EmailKind, Status | null> = {
  received: 'applied',
  interview: 'interviewing',
  offer: 'offer',
  rejected: 'rejected',
  unsorted: null,
};

/** Whether a raw value, such as a Home query string, is one of the known readings. */
export function isEmailKind(value: unknown): value is EmailKind {
  return typeof value === 'string' && (EMAIL_KINDS as readonly string[]).includes(value);
}

/** The status a reading suggests, or null for unsorted or an unknown raw value. */
export function suggestedStatus(kind: unknown): Status | null {
  return isEmailKind(kind) ? SUGGESTED_STATUS[kind] : null;
}

/** The status colour a reading is shown in: its suggestion, else neutral Saved. */
export function kindStatus(kind: unknown): Status {
  return suggestedStatus(kind) ?? 'saved';
}
