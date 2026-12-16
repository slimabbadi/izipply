import type { Status } from '@shared/types';
import { appliedLabel, replyLabel } from './dates';
import { isNoResponse } from './no-response';

/** The base facts of a job an update entry shows, already worded on the server. */
export interface JobBasicsData {
  company: string;
  title: string;
  status?: Status | null;
  noResponse?: boolean;
  applied?: string | null;
  reply?: string | null;
}

interface JobBasicsInput {
  company: string;
  title: string;
  status?: Status | null;
  appliedAt?: Date | number | null;
  noResponseAt?: Date | number | null;
  lastReplyAt?: Date | number | null;
}

const moment = (value?: Date | number | null) => (
  value == null ? null : value instanceof Date ? value : new Date(value)
);

/** Turns a job row into the words every update surface shows next to it. */
export function jobBasics(job: JobBasicsInput, now = new Date()): JobBasicsData {
  const applied = moment(job.appliedAt);
  const reply = moment(job.lastReplyAt);
  const noResponse = !!job.status && isNoResponse({ status: job.status, noResponseAt: job.noResponseAt });
  return {
    company: job.company,
    title: job.title,
    status: job.status ?? null,
    ...(noResponse && { noResponse: true }),
    applied: applied ? appliedLabel(applied, now) : null,
    reply: reply ? replyLabel(reply, now) : null,
  };
}
