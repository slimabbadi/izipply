import type { Status } from '@shared/types';

/**
 * The one thing a job asks of the owner now. Home and the job page both read it, so a row and the page it opens never
 * name different next steps. Null means there is nothing to press: the job is closed, or waits on someone else.
 */
export type NextStep = 'fill' | 'follow-up' | 'add-invite' | 'prepare' | 'add-date' | 'decide' | null;

export function nextStep({ status, noResponse = false, quiet = false, invite = false, interview = null }: {
  status: Status;
  /** Closed because no answer ever came. */
  noResponse?: boolean;
  /** Waited long enough to be worth a follow-up. */
  quiet?: boolean;
  /** An interview from a confirmed email that is not in the calendar yet. */
  invite?: boolean;
  /** The job's open interview: still to come, or already past. */
  interview?: 'coming' | 'past' | null;
}): NextStep {
  if (noResponse) return null;
  switch (status) {
    case 'saved':
    case 'filled':
      return 'fill';
    case 'applied':
      return invite ? 'add-invite' : quiet ? 'follow-up' : null;
    case 'interviewing':
      if (interview === 'coming') return 'prepare';
      if (invite) return 'add-invite';
      return interview === 'past' ? null : 'add-date';
    case 'offer':
      return interview === 'coming' ? 'prepare' : 'decide';
    case 'rejected':
    case 'withdrawn':
      return null;
  }
}
