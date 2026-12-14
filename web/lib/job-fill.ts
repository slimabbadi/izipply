import type { Status } from '@shared/types';
import { isClosed } from './stages';

/** Whether the job page offers the fill button: a posting address to open, and a job still in play. */
export const canFill = (job: { url: string; status: Status }) => /^https?:\/\//i.test(job.url) && !isClosed(job.status);
