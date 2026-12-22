/**
 * Lists filed mail the current matching rules disagree with, and can repair the cases that are
 * safe to change. Dry run by default: prints counts per job and per action with email ids, never
 * excerpts or subjects. It never calls a model and never changes a job's status or history.
 *
 * Production runs the bundled copy (dist/refile-mail.mjs); `pnpm exec tsx scripts/refile-mail.ts`
 * runs it locally. Only mail already filed under a job is considered. Cached mail the old rules
 * sent to no_match stays for rematchCached.
 */
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { inviteDisagrees, suggestedStatus } from '@shared/email-status';
import { cleanTitle } from '@shared/text';
import { norm } from '@shared/text';
import { STATUSES, type Status } from '@shared/types';
import * as schema from '../lib/db/schema';
import type { Db } from '../lib/db';
import { emails, gmailMessages, jobs } from '../lib/db/schema';
import { guessCompany, guessRole, statedEmployer } from '../lib/guess';
import { sortingSettings } from '../lib/judge';
import { findMeaning, isAutomatedSender, isNoise, mentionsJob } from '../lib/keywords';
import { writeJobs } from '../lib/jobs';
import {
  isNewApplication, matchMail, namesAgree, searchableCompany, type MatchCompany,
} from '../lib/mail-match';
import { isClosed } from '../lib/stages';
import type { WordRules } from '../lib/word-rules';

export type RefileAction = 'clear' | 'found' | 'refile' | 'check';

export interface RefileJobReport {
  company: string;
  actions: Record<RefileAction, string[]>;
}

export interface RefileReport {
  dryRun: boolean;
  scanned: number;
  /** Actions that would change, or did change, the mail rows. */
  planned: number;
  /** Rows actually written. Always 0 in a dry run. */
  changed: number;
  jobs: Record<string, RefileJobReport>;
  actions: Record<RefileAction, { count: number; ids: string[] }>;
}

export interface RefileOptions {
  apply?: boolean;
  batchSize?: number;
  wordRules?: WordRules;
  now?: Date;
}

type StoredEmail = typeof emails.$inferSelect;
type JobRow = Pick<typeof jobs.$inferSelect, 'id' | 'company' | 'title' | 'status' | 'appliedAt'>;
type Company = MatchCompany<JobRow>;

interface Plan {
  action: RefileAction;
  /** For found. */
  company?: string;
  role?: string;
  /** For found and refile. */
  kind?: StoredEmail['kind'];
  phrase?: string;
  /** For refile. */
  targetJobId?: string | null;
  state?: 'pending' | 'accepted';
}

const EMPTY_ACTIONS = (): Record<RefileAction, string[]> => ({ clear: [], found: [], refile: [], check: [] });
const ACTION_ORDER: RefileAction[] = ['clear', 'found', 'refile', 'check'];
const OLD_LEGAL_FORM = /\b(gmbh|mbh|ag|se|kg|co|ug|ev|inc|ltd|llc|corp|group|holding|gruppe)\b/g;
const DAY_MS = 86_400_000;
/** Rule 8 in the repair script only reviews receipts received in this many days; older ones stay for the owner. */
export const REFILE_REAPPLICATION_DAYS = 30;

function hasWords(text: string, words: string): boolean {
  return ` ${text} `.includes(` ${words} `);
}

/** The company key exactly as the old jobsMentioned read it. */
function oldCompanyKey(company: string): string {
  return norm(company).replace(OLD_LEGAL_FORM, '').replace(/\s+/g, ' ').trim();
}

/** Whether the old rule would have mentioned this job in the sender, subject or body. */
function oldWouldLink(job: JobRow, mail: { from: string; subject: string; text: string }): boolean {
  const key = oldCompanyKey(job.company);
  if (key.length <= 2 || hasWords(norm(job.title), key)) return false;
  return [mail.from, mail.subject, mail.text].some((place) => hasWords(norm(place), key));
}

const isLater = (next: Status, current: Status) => STATUSES.indexOf(next) > STATUSES.indexOf(current);

function pickJob(found: JobRow[], mail: { subject: string; text: string }): JobRow | null {
  if (found.length === 1) return found[0]!;
  const text = norm(`${mail.subject} ${mail.text}`);
  const named = found.filter((job) => job.title && hasWords(text, norm(cleanTitle(job.title))));
  if (named.length === 1) return named[0]!;
  const open = found.filter((job) => !isClosed(job.status));
  return open.length === 1 ? open[0]! : null;
}

function refilePlan(
  found: JobRow[],
  mail: { subject: string; text: string },
  kind: StoredEmail['kind'],
  phrase: string,
  invited: boolean,
): Plan {
  const target = pickJob(found, mail);
  const next = suggestedStatus({ kind, invited });
  const settled = !!target && !inviteDisagrees({ kind, invited }) && (kind === 'received' || kind === 'rejected') && !!next && !isLater(next, target.status);
  return {
    action: 'refile',
    targetJobId: target?.id ?? null,
    state: settled ? 'accepted' : 'pending',
    kind,
    phrase,
  };
}

function foundPlan(mail: { from: string; subject: string; text: string }, company: string, kind: StoredEmail['kind'], phrase: string): Plan {
  const name = company || guessCompany(mail);
  return { action: 'found', company: name, role: guessRole(mail, name), kind, phrase };
}

function planRow(
  row: StoredEmail,
  oldJob: JobRow,
  liveCompanies: Company[],
  texts: Map<string, string>,
  rules: WordRules,
  now: Date,
): Plan | null {
  const cached = texts.get(row.id)?.trim();
  const mail = { from: row.from, subject: row.subject, text: cached || row.excerpt };
  if (!oldWouldLink(oldJob, mail)) return null;

  const match = matchMail(liveCompanies, mail, statedEmployer(mail));
  const stated = match.statedEmployer;
  const canFile = !isNoise(mail, rules) && !(isAutomatedSender(row.from) && !mentionsJob(mail, rules));
  const newFound = canFile ? match.found : [];
  const wordMeaning = findMeaning(`${mail.subject}\n${mail.text}`, mail.subject, rules);
  const newApplication = (kind: StoredEmail['kind']) =>
    kind === 'received' && isNewApplication(kind, row.receivedAt, newFound);
  const recentReceipt = row.receivedAt.getTime() >= now.getTime() - REFILE_REAPPLICATION_DAYS * DAY_MS;
  const listedFound = (kind: StoredEmail['kind'], phrase: string) =>
    foundPlan(mail, stated || newFound[0]?.company || '', kind, phrase);

  // A model-dismissed mail linked under the old rule: release the old job and read it again.
  if (row.state === 'ignored' && row.kind === 'unsorted' && row.judgedBy !== '') {
    if (!canFile || !wordMeaning) return { action: 'clear' };
    const kind = wordMeaning.meaning;
    if (kind === 'received' && newApplication(kind)) {
      return recentReceipt ? listedFound(kind, wordMeaning.phrase) : { action: 'check' };
    }
    if (newFound.length) return refilePlan(newFound, mail, kind, wordMeaning.phrase, row.invited);
    return foundPlan(mail, stated, kind, wordMeaning.phrase);
  }

  // An accepted receipt whose stated employer is not the job's company, or a re-application.
  if (row.state === 'accepted' && row.kind === 'received') {
    if (!canFile) return { action: 'check' };
    const clear = wordMeaning ?? { meaning: 'received' as const, phrase: row.phrase };
    const kind = clear.meaning;
    if (kind === 'received' && newApplication(kind) && newFound.length) {
      return recentReceipt ? listedFound(kind, clear.phrase) : { action: 'check' };
    }
    const differs = !!stated && !namesAgree(stated, oldJob.company);
    if (stated && differs) {
      if (newFound.length) return refilePlan(newFound, mail, kind, clear.phrase, row.invited);
      return foundPlan(mail, stated, kind, clear.phrase);
    }
    // No differing stated employer: only the ordinary 14-day re-application rule above changes it.
    if (!stated) {
      const same = newFound.some((job) => job.id === row.jobId);
      if (same && kind === 'received') return null;
      return { action: 'check' };
    }
    const sameJob = newFound.some((job) => job.id === row.jobId);
    if (sameJob && kind === 'received') return null;
    return { action: 'check' };
  }

  // Everything else is listed only when the new rules no longer name the stored job.
  const sameJob = newFound.some((job) => job.id === row.jobId);
  const receiptAfterOlderApplication = row.kind === 'received' && newApplication('received');
  if (sameJob && !receiptAfterOlderApplication) return null;
  return { action: 'check' };
}

function reportRow(report: RefileReport, job: JobRow, emailId: string, plan: Plan): void {
  const jobEntry = (report.jobs[job.id] ??= { company: job.company, actions: EMPTY_ACTIONS() });
  jobEntry.actions[plan.action].push(emailId);
  report.actions[plan.action].ids.push(emailId);
  report.actions[plan.action].count++;
  if (plan.action !== 'check') report.planned++;
}

async function processBatch(
  db: Db,
  ids: string[],
  rules: WordRules,
  report: RefileReport,
  apply: boolean,
  now: Date,
): Promise<void> {
  if (!ids.length) return;
  // Lock order as writeJobs documents it: advisory lock (outside), job rows, downloaded mail, emails.
  const liveQuery = db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status, appliedAt: jobs.appliedAt,
  }).from(jobs).where(and(isNull(jobs.deletedAt), isNull(jobs.purgedAt))).orderBy(desc(jobs.updatedAt));
  const liveJobs = await (apply ? liveQuery.for('share') : liveQuery);
  const byId = new Map(liveJobs.map((job) => [job.id, job]));
  const liveCompanies: Company[] = liveJobs
    .map((job) => ({ job, key: searchableCompany(job.company, job.title) }))
    .filter((company) => company.key);

  const textQuery = db.select({ id: gmailMessages.id, text: gmailMessages.text })
    .from(gmailMessages).where(and(inArray(gmailMessages.id, ids), isNull(gmailMessages.erasedAt)));
  const texts = new Map((await (apply ? textQuery.for('share') : textQuery)).map((row) => [row.id, row.text]));

  const emailQuery = db.select().from(emails)
    .where(inArray(emails.id, ids)).orderBy(asc(emails.id));
  const rows = await (apply ? emailQuery.for('update') : emailQuery);

  for (const row of rows) {
    report.scanned++;
    if (!row.jobId) continue;
    const oldJob = byId.get(row.jobId);
    // The job was deleted or erased: leave its mail alone.
    if (!oldJob) continue;
    const plan = planRow(row, oldJob, liveCompanies, texts, rules, now);
    if (!plan) continue;
    if (apply && plan.action !== 'check') {
      if (plan.action === 'clear') {
        await db.update(emails).set({ jobId: null }).where(eq(emails.id, row.id));
      } else if (plan.action === 'found') {
        await db.update(emails).set({
          jobId: null,
          state: 'found',
          company: plan.company ?? '',
          role: plan.role ?? '',
          kind: plan.kind ?? row.kind,
          phrase: plan.phrase ?? '',
          wordsKind: plan.kind ?? row.kind,
          judgedBy: '',
          confidence: null,
          reason: '',
        }).where(eq(emails.id, row.id));
      } else if (plan.action === 'refile') {
        await db.update(emails).set({
          jobId: plan.targetJobId ?? null,
          state: plan.state ?? 'pending',
          kind: plan.kind ?? row.kind,
          phrase: plan.phrase ?? '',
          wordsKind: plan.kind ?? row.kind,
          judgedBy: '',
          confidence: null,
          reason: '',
        }).where(eq(emails.id, row.id));
      }
      report.changed++;
    }
    reportRow(report, oldJob, row.id, plan);
  }
}

/**
 * Checks filed mail against the current rules, in batches of one writeJobs transaction. With
 * `apply` false it only builds the report. Safe to run again: the second run changes nothing.
 */
export async function refileMail(db: Db, options: RefileOptions = {}): Promise<RefileReport> {
  const apply = options.apply ?? false;
  const batchSize = Math.max(1, Math.trunc(options.batchSize ?? 200));
  const now = options.now ?? new Date();
  const rules = options.wordRules ?? (await sortingSettings(db)).wordRules;
  const report: RefileReport = {
    dryRun: !apply,
    scanned: 0,
    planned: 0,
    changed: 0,
    jobs: {},
    actions: Object.fromEntries(ACTION_ORDER.map((action) => [action, { count: 0, ids: [] as string[] }])) as RefileReport['actions'],
  };
  const ids = (await db
    .select({ id: emails.id })
    .from(emails)
    .innerJoin(jobs, eq(jobs.id, emails.jobId))
    .where(and(
      isNotNull(emails.jobId),
      isNull(jobs.deletedAt),
      isNull(jobs.purgedAt),
    ))
    .orderBy(asc(emails.id))
    .then((rows) => rows.map((row) => row.id)));
  for (let start = 0; start < ids.length; start += batchSize) {
    const batch = ids.slice(start, start + batchSize);
    if (apply) {
      await writeJobs(db, (tx) => processBatch(tx, batch, rules, report, true, now));
    } else {
      await processBatch(db, batch, rules, report, false, now);
    }
  }
  return report;
}

const ACTION_LABEL: Record<RefileAction, string> = {
  clear: 'clear job', found: 'found', refile: 'refile', check: 'check by hand',
};

function printReport(report: RefileReport): void {
  console.log(report.dryRun ? 'Refile mail — dry run' : 'Refile mail — applied');
  const jobIds = Object.keys(report.jobs).sort();
  for (const jobId of jobIds) {
    const entry = report.jobs[jobId]!;
    const parts = ACTION_ORDER
      .filter((action) => entry.actions[action].length > 0)
      .map((action) => `${ACTION_LABEL[action]}=${entry.actions[action].length} [${entry.actions[action].join(', ')}]`);
    if (parts.length) console.log(`job ${jobId}${entry.company ? ` (${entry.company})` : ''}: ${parts.join('; ')}`);
  }
  for (const action of ACTION_ORDER) {
    const entry = report.actions[action];
    console.log(`${ACTION_LABEL[action]}: ${entry.count}${entry.ids.length ? ` [${entry.ids.join(', ')}]` : ''}`);
  }
  if (report.dryRun) {
    console.log(`Dry run: ${report.planned} change(s) proposed, nothing written. Pass --apply to write.`);
  } else {
    console.log(`Applied ${report.changed} change(s). ${report.planned - report.changed} proposed change(s) were left for another look.`);
  }
}

export function usage(): string {
  return [
    'Usage: node dist/refile-mail.mjs [--apply] [--batch-size N]',
    '',
    'Lists mail already filed under a job that the current matching rules disagree with.',
    'Dry run by default; pass --apply to release model-dismissed mail, re-file receipts, and',
    'turn clear applications to employers not on the board into Found applications.',
    'Never calls a model and never changes a job status or history.',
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
    const report = await refileMail(drizzle(client, { schema }), { apply: options.apply, batchSize: options.batchSize });
    printReport(report);
  } catch (error) {
    console.error('Refiling mail failed:', error);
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
