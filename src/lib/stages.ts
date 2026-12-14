import { STATUS_LABEL } from './types';
import type { Status } from './types';

/**
 * The board's columns, on the web and in the extension. `drop` is the status a job gets when it lands
 * there. Withdrawn has no column: both boards fold it away below the others.
 */
export const STAGES: { label: string; statuses: Status[]; drop: Status; empty: string }[] = [
  { label: 'To send', statuses: ['saved', 'filled'], drop: 'saved', empty: 'Jobs you’ve saved or started.' },
  { label: 'Applied', statuses: ['applied'], drop: 'applied', empty: 'Sent, waiting to hear back.' },
  { label: 'Interviewing', statuses: ['interviewing'], drop: 'interviewing', empty: 'Calls, interviews and tests.' },
  { label: 'Offer', statuses: ['offer'], drop: 'offer', empty: 'Offers you receive.' },
  { label: 'Rejected', statuses: ['rejected'], drop: 'rejected', empty: 'Rejections, including ones found in your email.' },
];

/** The name of the column a job sits in, or its own status name when it sits in the Withdrawn fold. */
export function stageLabel(status: Status): string {
  return STAGES.find((stage) => stage.statuses.includes(status))?.label ?? STATUS_LABEL[status];
}
