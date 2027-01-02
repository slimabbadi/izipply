import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull, lte, max, or } from 'drizzle-orm';
import type { Db } from './db';
import { deviceTokens, type AutoAdd } from './db/schema';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * The one endpoint a token opens. `/api/sync` (`sync`) writes jobs without asking; `/api/mcp` (`mcp`)
 * queues writes for the owner to approve, or adds sent applications when they chose that for the token, so one held
 * by an MCP client must never work on the former.
 */
export type TokenScope = 'sync' | 'mcp';

/** The one place a token is made: 256 random bits, of which only the hash is stored. */
export async function issueDeviceToken(db: Db, name: string, scope: TokenScope = 'sync') {
  const token = randomBytes(32).toString('base64url');
  const id = crypto.randomUUID();
  await db.insert(deviceTokens).values({ id, name, scope, hash: hash(token) });
  return { id, token };
}

export async function createDeviceToken(db: Db, name: string, scope: TokenScope = 'sync') {
  return (await issueDeviceToken(db, name, scope)).token;
}

export function listDeviceTokens(db: Db) {
  const { id, name, scope, autoAdd, createdAt, lastUsedAt } = deviceTokens;
  return db.select({ id, name, scope, autoAdd, createdAt, lastUsedAt }).from(deviceTokens).orderBy(desc(createdAt));
}

/**
 * When a browser extension last synced: the newest use of any `sync` token, or null when none has been used. One
 * aggregate over the few tokens there are. A token is marked used only when the server accepts it, so a refused or
 * revoked one never counts, and `mcp` tokens are another scope.
 */
export async function lastBrowserSync(db: Db): Promise<Date | null> {
  const [row] = await db.select({ at: max(deviceTokens.lastUsedAt) }).from(deviceTokens).where(eq(deviceTokens.scope, 'sync'));
  return row?.at ?? null;
}

/** Whether this MCP client's sent applications are added without asking. A browser's token has no such setting. */
export async function setAutoAdd(db: Db, id: string, autoAdd: AutoAdd): Promise<boolean> {
  const changed = await db.update(deviceTokens).set({ autoAdd })
    .where(and(eq(deviceTokens.id, id), eq(deviceTokens.scope, 'mcp'))).returning({ id: deviceTokens.id });
  return changed.length > 0;
}

export async function revokeDeviceToken(db: Db, id: string) {
  await db.delete(deviceTokens).where(eq(deviceTokens.id, id));
}

/** The token in an `Authorization: Bearer` header, if it has the shape of one of ours. */
export const bearerToken = (authorization: string) => /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1];

/** A token's last use is written at most this often; first use is always written. */
export const TOKEN_TOUCH_MS = 5 * 60_000;

/** The live token of exactly this scope, or undefined. A refused token is not marked as used. */
export async function verifyDeviceToken(db: Db, token: string, requiredScope: TokenScope, now = new Date()) {
  const tokenHash = hash(token);
  const [device] = await db.select({ id: deviceTokens.id, name: deviceTokens.name, lastUsedAt: deviceTokens.lastUsedAt })
    .from(deviceTokens)
    .where(and(eq(deviceTokens.hash, tokenHash), eq(deviceTokens.scope, requiredScope)));
  if (!device) return undefined;
  const cutoff = new Date(now.getTime() - TOKEN_TOUCH_MS);
  if (device.lastUsedAt === null || device.lastUsedAt <= cutoff) {
    // The throttle in the WHERE too: two first requests at once still write once.
    await db.update(deviceTokens)
      .set({ lastUsedAt: now })
      .where(and(
        eq(deviceTokens.hash, tokenHash),
        eq(deviceTokens.scope, requiredScope),
        or(isNull(deviceTokens.lastUsedAt), lte(deviceTokens.lastUsedAt, cutoff)),
      ));
  }
  return { id: device.id, name: device.name };
}

/** A request that sends an Authorization header is judged by it alone, never by the browser session. */
export async function canSync(db: Db, authorization: string | null, hasOwnerSession: () => Promise<boolean>) {
  if (authorization === null) return hasOwnerSession();
  const token = bearerToken(authorization);
  return !!token && !!(await verifyDeviceToken(db, token, 'sync'));
}
