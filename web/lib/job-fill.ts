import { safePostingUrl } from '@shared/list-view';
import type { Status } from '@shared/types';
import { isClosed } from './stages';

/** A stored posting address only becomes a link when it is http(s) with a host; shared with the extension. */
export const safeJobUrl = safePostingUrl;

/** Whether the job page offers the fill button: a posting address to open, and a job still in play. */
export const canFill = (job: { url: string; status: Status }) => safeJobUrl(job.url) !== null && !isClosed(job.status);
