import { and, eq } from 'drizzle-orm';
import type { Db } from './db';
import { gmailAccount } from './db/schema';

/**
 * One connect of one mailbox. Every connect seals its token anew, so disconnecting, switching
 * mailbox or connecting the same one again all make it another connection.
 */
export type Connection = Pick<typeof gmailAccount.$inferSelect, 'id' | 'refreshToken'>;

export const sameConnection = (connection: Connection) =>
  and(eq(gmailAccount.id, connection.id), eq(gmailAccount.refreshToken, connection.refreshToken));

/** The run's connection is gone: it stops and writes nothing more. */
export class Superseded extends Error {}

/**
 * Writes only while the connection still stands, holding its row so a disconnect waits for the
 * write. Disconnecting locks in the same order: the account, the downloaded mail, then emails.
 */
export function whileConnected<T>(db: Db, connection: Connection, write: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ id: gmailAccount.id }).from(gmailAccount).where(sameConnection(connection)).for('share');
    if (!row) throw new Superseded();
    return write(tx);
  });
}
