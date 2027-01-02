import { ACCENT_IDS } from './accent';
import { DETAIL_LIMITS } from './job-details';
import {
  array, boolean, discriminatedUnion, enumOf, integer, literal, nullable, object, optional, string, uuid,
} from './schema';
import type { Infer } from './schema';
import { STATUSES } from './types';

/** Text a server stores. Cleaned on both sides, because Postgres refuses NUL and a refused push is sent again. */
const text = (max: number, min?: number) => string({ min, max, clean: true });

export const syncId = text(200, 1);
const time = integer({ min: 0, max: 8_640_000_000_000_000 });
const status = enumOf(STATUSES);

const metaText = (key: keyof typeof DETAIL_LIMITS.companyMeta) =>
  optional(text(DETAIL_LIMITS.companyMeta[key]));
const items = optional(array(text(DETAIL_LIMITS.item), { max: DETAIL_LIMITS.items }));

export const syncCompanyMeta = object({
  website: metaText('website'),
  industry: metaText('industry'),
  size: metaText('size'),
  description: metaText('description'),
  employmentType: metaText('employmentType'),
  salary: metaText('salary'),
  workMode: metaText('workMode'),
});

export const syncApplication = object({
  id: syncId,
  // The same limits as the web app's job form.
  company: text(200),
  title: text(300),
  location: text(200),
  url: text(2000),
  urlKey: text(2000),
  source: text(100),
  status,
  appliedAt: optional(time),
  createdAt: time,
  updatedAt: time,
  notes: text(20_000),
  // Pasted by the owner, never scraped. Older devices simply have none.
  postingText: optional(text(20_000)),
  // Read from the posting when the owner records the job. Older devices send none.
  companyMeta: optional(syncCompanyMeta),
  requirements: items,
  tasks: items,
  history: array(object({ status, at: time, undated: optional(literal(true)) })),
  /**
   * Set only on a push that takes back a status change: the exact event it undid. The server
   * removes that event while it is still the newest one; an older server ignores the field.
   */
  undid: optional(object({ status, at: time })),
});
export type SyncApplication = Infer<typeof syncApplication>;

export const syncMutation = discriminatedUnion('kind', [
  object({ kind: literal('upsert'), job: syncApplication }),
  object({ kind: literal('status'), id: syncId, status, updatedAt: time }),
  object({ kind: literal('delete'), id: syncId, updatedAt: time }),
]);
export type SyncMutation = Infer<typeof syncMutation>;

export const syncChange = discriminatedUnion('kind', [
  object({ kind: literal('upsert'), job: syncApplication }),
  object({ kind: literal('delete'), id: syncId }),
]);
export type SyncChange = Infer<typeof syncChange>;

/**
 * The owner's accent theme and when it was chosen, so the latest choice wins on both sides. `value` is a plain string
 * so a theme this build doesn't know yet can't make a whole pull unreadable; the client ignores it.
 */
export const syncAccent = object({ value: string(), at: time });
export type SyncAccent = Infer<typeof syncAccent>;

/** The extension sends its choice only to a server whose pull carried `accent`; an older server would refuse it. */
export const syncAccentMutation = object({ kind: literal('accent'), accent: enumOf(ACCENT_IDS), updatedAt: time });
export type SyncAccentMutation = Infer<typeof syncAccentMutation>;

export const syncCursor = integer({ min: 0 });
export const syncPull = object({
  changes: array(syncChange),
  cursor: syncCursor,
  more: boolean(),
  epoch: optional(uuid()),
  // Absent from a server that doesn't know accents; null when the owner never chose one.
  accent: optional(nullable(syncAccent)),
});
export type SyncPull = Infer<typeof syncPull>;
