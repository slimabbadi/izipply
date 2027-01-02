import type { EmailKind } from '@/lib/db/schema';

export const EMAIL_OUTCOMES = ['applied', 'interviewing', 'offer', 'rejected'] as const;
export type EmailOutcome = (typeof EMAIL_OUTCOMES)[number];

/** How an email's meaning is worded on screen, for word matching and the model alike. */
export const READS_AS: Record<EmailKind, string> = {
  received: 'Application received',
  interview: 'Interview invitation',
  offer: 'Job offer',
  rejected: 'Rejection',
  unsorted: 'New email',
};
