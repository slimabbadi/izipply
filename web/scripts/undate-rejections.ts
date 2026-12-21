/**
 * Finds rejection events that were recorded in a bulk burst while the true date is unknown, and
 * repairs only those. Dry run by default: prints counts and job ids only, never subjects or names.
 * With --apply, jobs with an accepted rejection email get their newest rejection event retimed to
 * that email's received day through the existing response-date correction path; the rest get
 * `undated = true`. It never changes a job's status and never deletes a status event.
 *
 * Production runs the bundled copy (dist/undate-rejections.mjs); `pnpm exec tsx
 * scripts/undate-rejections.ts` runs it locally. Safe to run twice: the second run changes nothing.
 */
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Status } from '@shared/types';
import * as schema from '../lib/db/schema';
import type { Db } from '../lib/db';
import { emails, jobs, statusEvents } from '../lib/db/schema';
import { dayMoment, dayOf } from '../lib/dates';
import { writeJobs } from '../lib/jobs';
import { statusEventOrder } from '../lib/status-event-order';
import { placeResponse, type TimedEvent } from '../lib/jobs/timeline-placement';
import { retimeResponseEventIn } from '../lib/jobs/timeline';

/** A burst is at least this many rejected events within a sliding five-minute window. */
export const BURST_MIN_EVENTS = 20;
export const BURST_WINDOW_MS = 5 * 60_000;

export type UndateAction = 'retime' | 'undate' | 'check';

export interface UndateGroup {
  count: number;
  jobIds: string[];
}

export interface UndateReport {
  dryRun: boolean;
  /** Rejected events that are the newest event of a live job in a burst. */
  scanned: number;
  /** Changes a dry run proposes, or an apply set out to make. */
  planned: number;
  /** Changes actually written; always 0 in a dry run. */
  changed: number;
  retimed: UndateGroup;
  undated: UndateGroup;
  /** Jobs that need a look by hand, including a retime refused at write time. */
  check: UndateGroup;
}

export interface UndateOptions {
  apply?: boolean;
  batchSize?: number;
  now?: Date;
}

interface LiveEvent extends TimedEvent {
  undated: boolean;
}

interface Candidate {
  jobId: string;
  event: LiveEvent;
  appliedAt: Date | null;
  events: LiveEvent[];
  emailId?: string;
  emailAt?: Date;
}

interface PlanEntry extends Candidate {
  action: Exclude<UndateAction, 'check'>;
  day: string;
}

/** The ids of rejected events that sit in a window of BURST_MIN_EVENTS within BURST_WINDOW_MS. */
export function burstEventIds(events: readonly { id: string; at: Date }[]): Set<string> {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  // Difference array: each dense window ending at `right` marks its whole span once.
  const marks = new Int32Array(sorted.length + 1);
  let left = 0;
  for (let right = 0; right < sorted.length; right++) {
    while (sorted[right]!.at.getTime() - sorted[left]!.at.getTime() > BURST_WINDOW_MS) left++;
    if (right - left + 1 >= BURST_MIN_EVENTS) {
      marks[left]++;
      marks[right + 1]--;
    }
  }
  const ids = new Set<string>();
  let depth = 0;
  for (let index = 0; index < sorted.length; index++) {
    depth += marks[index]!;
    if (depth > 0) ids.add(sorted[index]!.id);
  }
  return ids;
}

function findCandidates(
  liveRows: {
    jobId: string; jobStatus: Status; appliedAt: Date | null;
    eventId: string; status: Status; at: Date; undated: boolean;
  }[],
  burst: Set<string>,
  emailsByJob: Map<string, { id: string; receivedAt: Date }>,
  now: Date,
): { candidates: Candidate[]; plans: PlanEntry[]; untouched: number } {
  const byJob = new Map<string, {
    status: Status; appliedAt: Date | null; events: LiveEvent[];
  }>();
  for (const row of liveRows) {
    const entry = byJob.get(row.jobId) ?? { status: row.jobStatus, appliedAt: row.appliedAt, events: [] };
    entry.events.push({ id: row.eventId, status: row.status, at: row.at, undated: row.undated });
    byJob.set(row.jobId, entry);
  }

  const candidates: Candidate[] = [];
  const plans: PlanEntry[] = [];
  let untouched = 0;
  for (const [jobId, entry] of byJob) {
    const newest = entry.events.at(-1);
    if (!newest || entry.status !== 'rejected' || newest.status !== 'rejected' || newest.undated || !burst.has(newest.id)) continue;
    const candidate: Candidate = {
      jobId, event: newest, appliedAt: entry.appliedAt, events: entry.events,
    };
    const mail = emailsByJob.get(jobId);
    if (!mail) {
      candidates.push(candidate);
      plans.push({ ...candidate, action: 'undate', day: '' });
      continue;
    }
    const day = dayOf(mail.receivedAt);
    const placed = dayOf(dayMoment(day, now)) === day
      && day <= dayOf(now)
      && !(entry.appliedAt && day < dayOf(entry.appliedAt))
      && placeResponse(entry.events, newest.id, day, now);
    if (!placed) {
      candidates.push({ ...candidate, emailId: mail.id, emailAt: mail.receivedAt });
      continue;
    }
    // Already dated exactly on that day's moment: nothing to change, so a second run is quiet.
    if (placed.getTime() === newest.at.getTime()) {
      untouched++;
      continue;
    }
    const planned: PlanEntry = {
      ...candidate, emailId: mail.id, emailAt: mail.receivedAt, action: 'retime', day,
    };
    candidates.push(planned);
    plans.push(planned);
  }
  return { candidates, plans, untouched };
}

/**
 * Repairs burst rejections. With `apply` false it only reads and reports the plan. With `apply`
 * true it writes in batches of `batchSize`, each batch in one writeJobs transaction.
 */
export async function undateRejections(db: Db, options: UndateOptions = {}): Promise<UndateReport> {
  const apply = options.apply ?? false;
  const batchSize = Math.max(1, Math.trunc(options.batchSize ?? 200));
  const now = options.now ?? new Date();

  const burstRows = await db.select({ id: statusEvents.id, at: statusEvents.at })
    .from(statusEvents)
    .where(eq(statusEvents.status, 'rejected'));
  const burst = burstEventIds(burstRows);

  const liveRows = await db.select({
    jobId: jobs.id, jobStatus: jobs.status, appliedAt: jobs.appliedAt,
    eventId: statusEvents.id, status: statusEvents.status, at: statusEvents.at, undated: statusEvents.undated,
  }).from(statusEvents)
    .innerJoin(jobs, eq(jobs.id, statusEvents.jobId))
    .where(and(isNull(jobs.deletedAt), isNull(jobs.purgedAt)))
    .orderBy(asc(jobs.id), ...statusEventOrder('asc'));

  // The newest accepted rejection email per job, read before planning.
  const liveJobIds = [...new Set(liveRows.map((row) => row.jobId))];
  const accepted = liveJobIds.length
    ? await db.select({ id: emails.id, jobId: emails.jobId, receivedAt: emails.receivedAt })
      .from(emails)
      .where(and(
        inArray(emails.jobId, liveJobIds),
        eq(emails.state, 'accepted'),
        eq(emails.kind, 'rejected'),
      ))
      .orderBy(asc(emails.jobId), asc(emails.receivedAt), asc(emails.id))
    : [];
  const emailsByJob = new Map<string, { id: string; receivedAt: Date }>();
  for (const mail of accepted) emailsByJob.set(mail.jobId!, { id: mail.id, receivedAt: mail.receivedAt });

  const { candidates, plans } = findCandidates(liveRows, burst, emailsByJob, now);
  const check: UndateGroup = { count: 0, jobIds: [] };
  for (const candidate of candidates) {
    if (!plans.some((plan) => plan.jobId === candidate.jobId)) {
      check.count++;
      check.jobIds.push(candidate.jobId);
    }
  }

  const report: UndateReport = {
    dryRun: !apply,
    scanned: candidates.length,
    planned: plans.length,
    changed: 0,
    retimed: { count: 0, jobIds: [] },
    undated: { count: 0, jobIds: [] },
    check,
  };

  if (!apply) {
    for (const plan of plans) {
      const group = plan.action === 'retime' ? report.retimed : report.undated;
      group.count++;
      group.jobIds.push(plan.jobId);
    }
    return report;
  }

  // Sort for a stable lock order across every transaction.
  const ordered = [...plans].sort((a, b) => a.jobId.localeCompare(b.jobId));
  for (let start = 0; start < ordered.length; start += batchSize) {
    const batch = ordered.slice(start, start + batchSize);
    const results: { jobId: string; action: UndateAction }[] = [];
    await writeJobs(db, async (tx) => {
      for (const item of batch) {
        const [job] = await tx.select({ id: jobs.id, status: jobs.status })
          .from(jobs)
          .where(and(eq(jobs.id, item.jobId), isNull(jobs.deletedAt), isNull(jobs.purgedAt)))
          .for('update');
        if (!job || job.status !== 'rejected') continue;
        const events = await tx.select({
          id: statusEvents.id, status: statusEvents.status, at: statusEvents.at, undated: statusEvents.undated,
        }).from(statusEvents)
          .where(eq(statusEvents.jobId, item.jobId))
          .orderBy(...statusEventOrder('asc'));
        const newest = events.at(-1);
        if (!newest || newest.id !== item.event.id || newest.status !== 'rejected' || newest.undated) continue;

        if (item.action === 'undate') {
          const updated = await tx.update(statusEvents)
            .set({ undated: true })
            .where(and(
              eq(statusEvents.id, item.event.id),
              eq(statusEvents.jobId, item.jobId),
              eq(statusEvents.undated, false),
            ))
            .returning({ id: statusEvents.id });
          if (!updated.length) continue;
          // Touch the job so its sync revision moves and the extension pulls the undated event.
          await tx.update(jobs)
            .set({ updatedAt: sql`greatest(clock_timestamp(), ${jobs.updatedAt} + interval '1 millisecond')` })
            .where(eq(jobs.id, item.jobId));
          results.push({ jobId: item.jobId, action: 'undate' });
          continue;
        }

        // The correction path only retimes while the accepted rejection email is still accepted.
        const [mail] = item.emailId
          ? await tx.select({ id: emails.id }).from(emails).where(and(
            eq(emails.id, item.emailId), eq(emails.jobId, item.jobId),
            eq(emails.state, 'accepted'), eq(emails.kind, 'rejected'),
          )).limit(1)
          : [];
        if (!mail || !item.emailAt) {
          results.push({ jobId: item.jobId, action: 'check' });
          continue;
        }
        const ok = await retimeResponseEventIn(tx, item.jobId, item.event.id, newest.at, item.emailAt, now);
        results.push({ jobId: item.jobId, action: ok ? 'retime' : 'check' });
      }
    });
    for (const result of results) {
      if (result.action === 'retime') {
        report.retimed.count++;
        report.retimed.jobIds.push(result.jobId);
        report.changed++;
      } else if (result.action === 'undate') {
        report.undated.count++;
        report.undated.jobIds.push(result.jobId);
        report.changed++;
      } else {
        report.check.count++;
        report.check.jobIds.push(result.jobId);
      }
    }
  }
  return report;
}

function printReport(report: UndateReport): void {
  console.log(report.dryRun ? 'Undate rejections — dry run' : 'Undate rejections — applied');
  console.log(`Candidates: ${report.scanned}`);
  const line = (label: string, group: UndateGroup) =>
    console.log(`${label}: ${group.count}${group.jobIds.length ? ` [${group.jobIds.join(', ')}]` : ''}`);
  line('Retime to email day', report.retimed);
  line('Mark undated', report.undated);
  line('Check by hand', report.check);
  if (report.dryRun) {
    console.log(`Dry run: ${report.planned} change(s) proposed, nothing written. Pass --apply to write.`);
  } else {
    console.log(`Applied ${report.changed} change(s). ${report.check.count} job(s) need a look by hand.`);
  }
}

export function usage(): string {
  return [
    'Usage: node dist/undate-rejections.mjs [--apply] [--batch-size N]',
    '',
    'Finds rejected events recorded in a burst of 20 or more rejections within five minutes on',
    'live jobs. Jobs with an accepted rejection email get the event retimed to that email’s day;',
    'the rest are marked undated so the date is not shown or counted. Dry run by default; pass',
    '--apply to write. Prints counts and job ids only.',
  ].join('\n');
}

function parseArgs(argv: string[]): { apply: boolean; batchSize: number; help: boolean } | null {
  let apply = false;
  let batchSize = 200;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') apply = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--batch-size') {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1) return null;
      batchSize = value;
    } else return null;
  }
  return { apply, batchSize, help };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set. See web/README.md.');
    process.exitCode = 1;
    return;
  }
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    const report = await undateRejections(drizzle(client, { schema }), {
      apply: options.apply,
      batchSize: options.batchSize,
    });
    printReport(report);
  } catch (error) {
    console.error('Undating rejections failed:', error);
    process.exitCode = 1;
  } finally {
    await client.end().catch((error) => console.error('Could not close the database connection:', error));
  }
}

function isMain(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === process.argv[1];
  }
}

if (isMain()) await main();
