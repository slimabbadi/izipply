import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, max } from 'drizzle-orm';
import type { Db } from './db';
import { deviceTokens } from './db/schema';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * The one endpoint a token opens. `/api/sync` (`sync`) writes jobs without asking; `/api/mcp` (`mcp`)
 * only queues writes for the owner to approve, so a token held by an MCP client must never work on the former.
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
  const { id, name, scope, createdAt, lastUsedAt } = deviceTokens;
  return db.select({ id, name, scope, createdAt, lastUsedAt }).from(deviceTokens).orderBy(desc(createdAt));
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

export async function revokeDeviceToken(db: Db, id: string) {
  await db.delete(deviceTokens).where(eq(deviceTokens.id, id));
}

/** The token in an `Authorization: Bearer` header, if it has the shape of one of ours. */
export const bearerToken = (authorization: string) => /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1];

/** The live token of exactly this scope, or undefined. A refused token is not marked as used. */
export async function verifyDeviceToken(db: Db, token: string, requiredScope: TokenScope) {
  const [device] = await db.update(deviceTokens)
    .set({ lastUsedAt: new Date() })
    .where(and(eq(deviceTokens.hash, hash(token)), eq(deviceTokens.scope, requiredScope)))
    .returning({ name: deviceTokens.name });
  return device;
}

/** A request that sends an Authorization header is judged by it alone, never by the browser session. */
export async function canSync(db: Db, authorization: string | null, hasOwnerSession: () => Promise<boolean>) {
  if (authorization === null) return hasOwnerSession();
  const token = bearerToken(authorization);
  return !!token && !!(await verifyDeviceToken(db, token, 'sync'));
}
