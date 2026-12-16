import { z } from 'zod/mini';
import { NOTIFICATION_KINDS, NOTIFICATION_LIMIT, NOTIFICATION_TYPES } from './notifications';

const time = z.int().check(z.minimum(0), z.maximum(8_640_000_000_000_000));

const text = (max: number) => z.string().check(z.maxLength(max));

export const notificationEvent = z.object({
  id: z.string().check(z.minLength(1), z.maxLength(64)),
  type: z.enum(NOTIFICATION_TYPES),
  kind: z.enum(NOTIFICATION_KINDS),
  company: z.optional(text(200)),
  title: z.optional(text(300)),
  jobId: z.optional(z.string().check(z.minLength(1), z.maxLength(200))),
  at: time,
});

/** What `GET /api/notifications` answers: the newest waiting events, capped, and the full count. */
export const notificationFeed = z.object({
  events: z.array(notificationEvent).check(z.maxLength(NOTIFICATION_LIMIT)),
  total: z.int().check(z.minimum(0)),
});
