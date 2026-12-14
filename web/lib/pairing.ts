import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from './db';
import { pairingCodes } from './db/schema';
import { issueDeviceToken } from './device-tokens';
import { CODE_ALPHABET, CODE_LENGTH, formatCode, normalizeCode } from '@shared/pairing-code';

export { CODE_ALPHABET, CODE_LENGTH, formatCode, normalizeCode };

/** 31^8 is about 8.5 × 10^11 codes; a guess has 5 tries before the code dies. */
export const MAX_ATTEMPTS = 5;
export const PAIRING_TTL_MS = 10 * 60_000;
/** Used-up and expired rows stay this long past their expiry, so Settings can still say "connected". */
const KEEP_MS = 60 * 60_000;
export const DEVICE_NAME_MAX = 80;

/** Uniform over the alphabet: `randomInt` rejects values that would bias the pick. */
export function generateCode(): string {
  let code = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * Keyed with the server's secret, so the 40 bits of a code can't be guessed offline from a copy of the database:
 * the hash alone is not enough, and the row is gone ten minutes after it was made.
 */
function digest(code: string): Buffer {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET is not set');
  return createHmac('sha256', secret).update('izipply pairing code\0').update(code).digest();
}

/** A code that can still be redeemed: not used, not expired, not out of attempts. */
const live = (now: Date) => and(
  isNull(pairingCodes.redeemedAt),
  gt(pairingCodes.expiresAt, now),
  lt(pairingCodes.attempts, MAX_ATTEMPTS),
);

/** Deletes rows that expired more than an hour ago. Safe to run at any time; the worker runs it hourly. */
export async function deleteStalePairingCodes(db: Db, now = new Date()): Promise<number> {
  const gone = await db.delete(pairingCodes)
    .where(lt(pairingCodes.expiresAt, new Date(now.getTime() - KEEP_MS)))
    .returning({ id: pairingCodes.id });
  return gone.length;
}

/**
 * Makes the one live code. An earlier code that was never used stops working, so there is never more than one
 * code to guess.
 */
export async function createPairingCode(db: Db, deviceName: string, now = new Date()) {
  const code = generateCode();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  const id = await db.transaction(async (tx) => {
    await deleteStalePairingCodes(tx, now);
    await tx.delete(pairingCodes).where(isNull(pairingCodes.redeemedAt));
    const [row] = await tx.insert(pairingCodes)
      .values({ hash: digest(code).toString('hex'), deviceName, expiresAt, createdAt: now })
      .returning({ id: pairingCodes.id });
    return row.id;
  });
  return { id, code: formatCode(code), expiresAt };
}

/**
 * Trades a code for a device token (scope `sync`), once. Returns undefined for every kind of refusal (wrong,
 * used, expired, locked, malformed) so the caller can't tell them apart.
 *
 * The live rows are locked for the whole transaction, so two exchanges of one code run one after the other and
 * the second finds it used; and a burst of wrong guesses is counted one by one, so it can't outrun the limit.
 */
export async function redeemPairingCode(db: Db, input: string, now = new Date()): Promise<string | undefined> {
  const code = normalizeCode(input);
  // A malformed guess is hashed and compared like any other, so how long the answer takes says nothing.
  const guess = digest(code ?? '');
  return db.transaction(async (tx) => {
    const candidates = await tx.select({ id: pairingCodes.id, hash: pairingCodes.hash, deviceName: pairingCodes.deviceName })
      .from(pairingCodes).where(live(now)).for('update');
    let match: (typeof candidates)[number] | undefined;
    // No early exit: every live row is compared, and at least one comparison always happens.
    for (const row of candidates.length ? candidates : [{ id: '', hash: guess.toString('hex'), deviceName: '' }]) {
      if (timingSafeEqual(Buffer.from(row.hash, 'hex'), guess) && code && row.id) match = row;
    }
    if (!match) {
      await tx.update(pairingCodes).set({ attempts: sql`${pairingCodes.attempts} + 1` }).where(live(now));
      return undefined;
    }
    const { id: tokenId, token } = await issueDeviceToken(tx, match.deviceName);
    await tx.update(pairingCodes).set({ redeemedAt: now, tokenId }).where(eq(pairingCodes.id, match.id));
    return token;
  });
}

export type PairingStatus =
  | { state: 'waiting'; expiresAt: Date }
  | { state: 'connected'; deviceName: string }
  | { state: 'expired' }
  | { state: 'locked' };

/** What Settings shows for the code it made. Owner only: the caller checks. */
export async function pairingStatus(db: Db, id: string, now = new Date()): Promise<PairingStatus> {
  const [row] = await db.select().from(pairingCodes).where(eq(pairingCodes.id, id));
  if (!row) return { state: 'expired' };
  if (row.redeemedAt) return { state: 'connected', deviceName: row.deviceName };
  if (row.expiresAt <= now) return { state: 'expired' };
  if (row.attempts >= MAX_ATTEMPTS) return { state: 'locked' };
  return { state: 'waiting', expiresAt: row.expiresAt };
}
