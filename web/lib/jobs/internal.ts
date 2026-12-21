import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { jobAliases } from '../db/schema';

export const newId = () => crypto.randomUUID();

/**
 * Runs a write that touches jobs. The advisory lock is held to commit, so writes for the same account run one at a time.
 *
 * Lock order: this lock, then the Gmail connection (whileConnected), then job rows, then downloaded mail
 * (gmail_messages), then emails, then the tables that hang off a job.
 *
 * Because writers holding this lock never run side by side, the order in which one of them takes rows can't
 * deadlock it against another: addFoundJob, acceptReplies and undoAcceptedReplies take emails before the job,
 * safely. Every transaction that locks a job and changes mail must hold this lock too (linkFound, storeEmail).
 */
export function writeJobs<T>(db: Db, write: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    // Keep revision order equal to commit order, so a pull cannot skip an uncommitted write.
    await tx.execute(sql`select pg_advisory_xact_lock(45121, hashtext(coalesce(nullif(current_setting('app.user_id', true), ''), '00000000-0000-0000-0000-000000000000')))`);
    return write(tx);
  });
}

export async function resolveJobId(db: Db, id: string): Promise<string> {
  const [alias] = await db.select({ id: jobAliases.jobId }).from(jobAliases).where(eq(jobAliases.id, id));
  return alias?.id ?? id;
}
