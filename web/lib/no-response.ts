import type { Status } from '@shared/types';

/** The label the web app gives an applied application the owner closed with no answer. */
export const NO_RESPONSE_LABEL = 'No response';

/** Whether a job is closed as no response. Its status stays `applied` so an older extension reads it. */
export const isNoResponse = (job: { status: Status; noResponseAt?: Date | number | null }): boolean =>
  job.status === 'applied' && job.noResponseAt != null;
