import { norm } from '@shared/text';
import { compareStatusEvents } from '@shared/types';
import type { Status } from '@shared/types';
import { calendarDay, dayOf } from '../dates';
import { ARROW, CONFIRMATION_END, CONFIRMATION_LEAD, isNotCompany, plainText } from '../guess';

/**
 * Issues the MCP server reports next to a job. They never block a change on their own: the owner
 * approves every write, and a warning here is something to look at before approving.
 */
export type IssueSeverity = 'warning' | 'notice';

export interface JobIssue {
  code: string;
  severity: IssueSeverity;
  message: string;
}

export interface ValidationJob {
  company: string;
  title: string;
  url: string;
  status: Status;
  appliedAt: Date | null;
}

export interface ValidationEvent {
  status: Status;
  at: Date;
  undated?: boolean;
}

export interface ValidationDuplicate {
  id: string;
  company: string;
  title: string;
  /** `company` alone is only a hint: a second role at the same employer is a separate job. */
  matches: 'link' | 'company and role' | 'company';
}

const DAY = 86_400_000;
const EMAIL_SENTENCE = /submitted successfully|successfully submitted|has been received|will get back to you|interest in our services/i;

/** A company that reads like something the mail reader picked up by mistake. */
function looksWrong(company: string, title: string): boolean {
  const name = plainText(company).trim();
  return !!name && (
    ARROW.test(name) || isNotCompany(name) || CONFIRMATION_LEAD.test(name) || CONFIRMATION_END.test(name)
    // A name in another script normalizes to nothing, which would "equal" an empty role.
    || (!!norm(name) && norm(name) === norm(title))
  );
}
const isSent = (status: Status) => status !== 'saved' && status !== 'filled';

/** Calendar days apart, counted from the stored dates rather than from the clock. */
const daysApart = (a: string, b: string) => Math.abs(calendarDay(a).getTime() - calendarDay(b).getTime()) / DAY;

/**
 * What looks inconsistent about one job: a status without its date, history that disagrees with
 * the status, a missing identity or link, and jobs that look like the same posting.
 */
export function jobIssues(
  job: ValidationJob,
  history: ValidationEvent[],
  duplicates: ValidationDuplicate[],
  now = new Date(),
): JobIssue[] {
  const issues: JobIssue[] = [];
  const today = dayOf(now);
  const company = job.company.trim();
  const title = job.title.trim();
  const latest = history.at(-1);

  if (!company && !title) {
    issues.push({
      code: 'missing_identity',
      severity: 'warning',
      message: 'This job has no company and no role, so it is hard to tell apart.',
    });
  } else {
    if (!company) issues.push({ code: 'missing_company', severity: 'notice', message: 'No company is recorded.' });
    if (!title) issues.push({ code: 'missing_title', severity: 'notice', message: 'No role is recorded.' });
  }
  if (looksWrong(company, title)) {
    issues.push({
      code: 'suspicious_company',
      severity: 'warning',
      message: 'The company looks like a job board, a mail fragment or the role, not an employer.',
    });
  }
  if (EMAIL_SENTENCE.test(plainText(title))) {
    issues.push({
      code: 'title_is_email_text',
      severity: 'warning',
      message: 'The role reads like a sentence from a confirmation email.',
    });
  }
  if (!job.url.trim()) {
    issues.push({ code: 'missing_url', severity: 'notice', message: 'No posting link is saved.' });
  }

  if (isSent(job.status) && !job.appliedAt) {
    issues.push({
      code: 'sent_without_date',
      severity: 'warning',
      message: 'The status says this application was sent, but no date sent is recorded.',
    });
  }
  if (!isSent(job.status) && job.appliedAt) {
    issues.push({
      code: 'unsent_with_date',
      severity: 'warning',
      message: 'A date sent is recorded while the job is not marked as sent.',
    });
  }

  if (job.appliedAt && dayOf(job.appliedAt) > today) {
    issues.push({
      code: 'future_applied_date',
      severity: 'warning',
      message: `The date sent (${dayOf(job.appliedAt)}) is in the future.`,
    });
  }
  // An undated event has no known day, so it can never be dated in the future.
  const futureEvents = history.filter((event) => !event.undated && dayOf(event.at) > today);
  if (futureEvents.length) {
    issues.push({
      code: 'future_status_event',
      severity: 'warning',
      message: `The status history has ${futureEvents.length} entries dated after today.`,
    });
  }

  const appliedEvents = history.filter((event) => event.status === 'applied' && !event.undated);
  const firstApplied = appliedEvents.sort(compareStatusEvents)[0];
  if (job.appliedAt && firstApplied && daysApart(dayOf(job.appliedAt), dayOf(firstApplied.at)) > 1) {
    issues.push({
      code: 'applied_date_mismatch',
      severity: 'warning',
      message:
        `The date sent (${dayOf(job.appliedAt)}) and the first applied status ` +
        `(${dayOf(firstApplied.at)}) disagree.`,
    });
  }

  if (!history.length) {
    issues.push({
      code: 'no_status_history',
      severity: 'notice',
      message: 'No status history is recorded for this job.',
    });
  } else if (latest && latest.status !== job.status) {
    issues.push({
      code: 'status_history_mismatch',
      severity: 'warning',
      message: `The job is ${job.status}, but its latest status history entry is ${latest.status}.`,
    });
  }

  for (const duplicate of duplicates) {
    issues.push({
      code: 'duplicate_candidate',
      severity: 'warning',
      message:
        `Job ${duplicate.id} (${duplicate.company || 'no company'} — ${duplicate.title || 'no role'}) ` +
        `matches this job by ${duplicate.matches}.`,
    });
  }

  return issues;
}
