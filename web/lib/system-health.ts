import { isNull, sql } from 'drizzle-orm';
import type { Db } from './db';
import { gmailAccount, gmailMessages, jobs } from './db/schema';
import { pendingEmailCount } from './emails';
import { pendingProposalCount } from './mcp/proposals';
import { logWarn, release } from './telemetry';

const DAY = 24 * 60 * 60 * 1000;

export interface SystemHealth {
  version: string;
  uptimeSeconds: number;
  nodeVersion: string;
  dbLatencyMs: number;
  /** Null when the database can't say. */
  dbBytes: number | null;
  counts: { liveJobs: number; pendingReplies: number; pendingProposals: number };
  gmail: {
    connected: boolean;
    email: string;
    watchExpiresAt: Date | null;
    /** Connected, with less than a day of watch left, or none. The worker normally keeps over six days. */
    watchExpiringSoon: boolean;
    lastMessageAt: Date | null;
  };
  monitoring: { sentryConfigured: boolean; workerPingConfigured: boolean };
}

async function latency(db: Db): Promise<number> {
  const start = performance.now();
  await db.execute(sql`select 1`);
  return Math.round((performance.now() - start) * 10) / 10;
}

async function databaseBytes(db: Db): Promise<number | null> {
  try {
    const result = (await db.execute(sql`select pg_database_size(current_database()) as bytes`)) as unknown as {
      rows: { bytes: string | number }[];
    };
    return Number(result.rows[0].bytes);
  } catch (error) {
    logWarn('health.database_size_unavailable', { error });
    return null;
  }
}

/** Operational numbers for Settings. Counts and timestamps only: no email text and no tokens are read. */
export async function getSystemHealth(db: Db, now = new Date()): Promise<SystemHealth> {
  // First, on its own, so the other queries don't queue ahead of the one being timed.
  const dbLatencyMs = await latency(db);
  const [dbBytes, liveJobs, pendingReplies, pendingProposals, accounts, messages] = await Promise.all([
    databaseBytes(db),
    db.$count(jobs, isNull(jobs.deletedAt)),
    pendingEmailCount(db),
    pendingProposalCount(db),
    db.select({ email: gmailAccount.email, watchExpiresAt: gmailAccount.watchExpiresAt }).from(gmailAccount).limit(1),
    db
      .select({
        last: sql<Date | null>`coalesce(max(${gmailMessages.receivedAt}), max(${gmailMessages.fetchedAt}))`
          .mapWith(gmailMessages.receivedAt),
      })
      // An erased email keeps its id and date so it isn't read again, but it isn't mail the worker is still reading.
      .from(gmailMessages).where(isNull(gmailMessages.erasedAt)),
  ]);
  const account = accounts.at(0);
  const watchExpiresAt = account?.watchExpiresAt ?? null;
  return {
    version: release(),
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    dbLatencyMs,
    dbBytes,
    counts: { liveJobs, pendingReplies, pendingProposals },
    gmail: {
      connected: !!account,
      email: account?.email ?? '',
      watchExpiresAt,
      watchExpiringSoon: !!account && (!watchExpiresAt || watchExpiresAt.getTime() - now.getTime() < DAY),
      lastMessageAt: messages[0]?.last ?? null,
    },
    monitoring: {
      sentryConfigured: Boolean(process.env.SENTRY_DSN),
      workerPingConfigured: Boolean(process.env.JOBFILL_WORKER_PING_URL),
    },
  };
}
