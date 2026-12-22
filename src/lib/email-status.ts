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

/**
 * Everything a suggestion rests on: what the text was read as, and whether the email itself carries a
 * calendar invitation. Both are required, so no caller can suggest a status from the text alone.
 */
export interface EmailReading {
  kind: unknown;
  invited: boolean;
}

/**
 * The text reads as a rejection or a plain receipt, while the email invites the owner to a meeting.
 * It stays true once the invitation is added, dismissed or past: the email still said both.
 */
export function inviteDisagrees({ kind, invited }: EmailReading): boolean {
  return invited && (kind === 'rejected' || kind === 'received');
}

/** The reading to show and act on: unsorted when the text and the invitation disagree, so the owner decides. */
export function settledKind(email: { kind: EmailKind; invited: boolean }): EmailKind {
  return inviteDisagrees(email) ? 'unsorted' : email.kind;
}

/** The status an email suggests, or null when it is unsorted, unknown or at odds with its own invitation. */
export function suggestedStatus(email: EmailReading): Status | null {
  return isEmailKind(email.kind) && !inviteDisagrees(email) ? SUGGESTED_STATUS[email.kind] : null;
}

/** The status colour a reading is shown in: its suggestion, else neutral Saved. */
export function kindStatus(kind: unknown): Status {
  return (isEmailKind(kind) ? SUGGESTED_STATUS[kind] : null) ?? 'saved';
}

/** Below this the model's answer is a guess, and every surface says "probably". */
const SURE_FROM = 0.75;

/** Whether the model wasn't sure. Word matching gives no confidence, so it never counts as unsure. */
export function isUnsure(confidence: number | null): boolean {
  return confidence !== null && confidence < SURE_FROM;
}
