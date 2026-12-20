import { isNull, lt, or } from 'drizzle-orm';
import { parseAccent } from '@shared/accent';
import type { Accent } from '@shared/accent';
import type { Db } from './db';
import { appSettings } from './db/schema';

/** The owner's accent theme and when it was chosen. */
export interface StoredAccent {
  value: Accent;
  at: number;
}

const toStored = (row: { accent: Accent | null; at: Date | null } | undefined): StoredAccent | null =>
  row?.accent && row.at ? { value: row.accent, at: row.at.getTime() } : null;

/** The stored choice, or null while the owner has never picked one (every reader then shows teal). */
export async function readAccent(db: Db): Promise<StoredAccent | null> {
  const [row] = await db.select({ accent: appSettings.accent, at: appSettings.accentUpdatedAt }).from(appSettings).limit(1);
  return toStored(row);
}

/**
 * Stores a choice if it is newer than the one kept (last write wins), whichever path it came from, and returns what
 * is stored afterwards: the choice, or the newer one that beat it. Null when `value` isn't one of the themes, so
 * a made-up value never reaches the column. A time in the future counts as now, so one device with a wrong clock
 * can't lock every other choice out.
 */
export async function writeAccent(db: Db, value: unknown, at: number, now = Date.now()): Promise<StoredAccent | null> {
  const accent = parseAccent(value);
  if (!accent || !Number.isSafeInteger(at) || at < 0) return null;
  const moment = new Date(Math.min(at, now));
  const [written] = await db.insert(appSettings)
    .values({ id: 'app', accent, accentUpdatedAt: moment })
    .onConflictDoUpdate({
      target: [appSettings.userId, appSettings.id],
      set: { accent, accentUpdatedAt: moment },
      setWhere: or(isNull(appSettings.accentUpdatedAt), lt(appSettings.accentUpdatedAt, moment)),
    })
    .returning({ accent: appSettings.accent, at: appSettings.accentUpdatedAt });
  return toStored(written) ?? readAccent(db);
}

