import { safePostingUrl } from '@shared/list-view';
import { isSent, type Status } from '@shared/types';

/** A stored posting address only becomes a link when it is http(s) with a host; shared with the extension. */
export const safeJobUrl = safePostingUrl;

/** Whether the job page offers the fill button: a posting address to open, and an application not sent yet. */
export const canFill = (job: { url: string; status: Status }) => safeJobUrl(job.url) !== null && !isSent(job.status);
