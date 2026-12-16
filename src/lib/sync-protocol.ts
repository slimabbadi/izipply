import { z } from 'zod/mini';
import { ACCENT_IDS } from './accent';
import { DETAIL_LIMITS } from './job-details';
import { STATUSES } from './types';

export const syncId = z.string().check(z.minLength(1), z.maxLength(200));
const time = z.int().check(z.minimum(0), z.maximum(8_640_000_000_000_000));
const status = z.enum(STATUSES);

const metaText = (key: keyof typeof DETAIL_LIMITS.companyMeta) =>
  z.optional(z.string().check(z.maxLength(DETAIL_LIMITS.companyMeta[key])));
const items = z.optional(
  z.array(z.string().check(z.maxLength(DETAIL_LIMITS.item))).check(z.maxLength(DETAIL_LIMITS.items)),
);

export const syncCompanyMeta = z.object({
  website: metaText('website'),
  industry: metaText('industry'),
  size: metaText('size'),
  description: metaText('description'),
  employmentType: metaText('employmentType'),
  salary: metaText('salary'),
  workMode: metaText('workMode'),
});

export const syncApplication = z.object({
  id: syncId,
  // The same limits as the web app's job form.
  company: z.string().check(z.maxLength(200)),
  title: z.string().check(z.maxLength(300)),
  location: z.string().check(z.maxLength(200)),
  url: z.string().check(z.maxLength(2000)),
  urlKey: z.string().check(z.maxLength(2000)),
  source: z.string().check(z.maxLength(100)),
  status,
  appliedAt: z.optional(time),
  createdAt: time,
  updatedAt: time,
  notes: z.string().check(z.maxLength(20_000)),
  // Pasted by the owner, never scraped. Older devices simply have none.
  postingText: z.optional(z.string().check(z.maxLength(20_000))),
  // Read from the posting when the owner records the job. Older devices send none.
  companyMeta: z.optional(syncCompanyMeta),
  requirements: items,
  tasks: items,
  history: z.array(z.object({ status, at: time })),
  /**
   * Set only on a push that takes back a status change: the exact event it undid. The server
   * removes that event while it is still the newest one; an older server ignores the field.
   */
  undid: z.optional(z.object({ status, at: time })),
});

export const syncMutation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), job: syncApplication }),
  z.object({ kind: z.literal('status'), id: syncId, status, updatedAt: time }),
  z.object({ kind: z.literal('delete'), id: syncId, updatedAt: time }),
]);
export type SyncMutation = z.infer<typeof syncMutation>;

export const syncChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), job: syncApplication }),
  z.object({ kind: z.literal('delete'), id: syncId }),
]);
export type SyncChange = z.infer<typeof syncChange>;

/**
 * The owner's accent theme and when it was chosen, so the latest choice wins on both sides. `value` is a plain string
 * so a theme this build doesn't know yet can't make a whole pull unreadable; the client ignores it.
 */
export const syncAccent = z.object({ value: z.string(), at: time });

/** The extension sends its choice only to a server whose pull carried `accent`; an older server would refuse it. */
export const syncAccentMutation = z.object({ kind: z.literal('accent'), accent: z.enum(ACCENT_IDS), updatedAt: time });
export type SyncAccentMutation = z.infer<typeof syncAccentMutation>;

export const syncCursor = z.int().check(z.nonnegative());
export const syncPull = z.object({
  changes: z.array(syncChange),
  cursor: syncCursor,
  more: z.boolean(),
  epoch: z.optional(z.uuid()),
  // Absent from a server that doesn't know accents; null when the owner never chose one.
  accent: z.optional(z.nullable(syncAccent)),
});
