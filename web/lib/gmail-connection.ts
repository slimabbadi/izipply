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
 * Checks the connection still stands and holds its row for share until the transaction ends, so a
 * disconnect waits for the write. Disconnecting locks in the same order: the account, then the
 * downloaded mail, then emails.
 */
export async function requireConnection(tx: Db, connection: Connection): Promise<void> {
  const [row] = await tx.select({ id: gmailAccount.id }).from(gmailAccount).where(sameConnection(connection)).for('share');
  if (!row) throw new Superseded();
}

/** Runs a write only while the connection still stands, in a transaction of its own. */
export function whileConnected<T>(db: Db, connection: Connection, write: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await requireConnection(tx, connection);
    return write(tx);
  });
}
