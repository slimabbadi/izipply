import {
  NOTIFICATION_COMPANY_MAX, NOTIFICATION_KINDS, NOTIFICATION_LIMIT, NOTIFICATION_TITLE_MAX, NOTIFICATION_TYPES,
} from './notifications';
import { array, boolean, enumOf, integer, object, optional, string } from './schema';

const time = integer({ min: 0, max: 8_640_000_000_000_000 });

const text = (max: number) => string({ max });

export const notificationEvent = object({
  id: string({ min: 1, max: 64 }),
  type: enumOf(NOTIFICATION_TYPES),
  kind: enumOf(NOTIFICATION_KINDS),
  unsure: optional(boolean()),
  company: optional(text(NOTIFICATION_COMPANY_MAX)),
  title: optional(text(NOTIFICATION_TITLE_MAX)),
  jobId: optional(string({ min: 1, max: 200 })),
  at: time,
});

/** What `GET /api/notifications` answers: the newest waiting events, capped, and the full count. */
export const notificationFeed = object({
  events: array(notificationEvent, { max: NOTIFICATION_LIMIT }),
  total: integer({ min: 0 }),
});
