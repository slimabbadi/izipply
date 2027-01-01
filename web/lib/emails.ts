import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { inviteDisagrees, settledKind, suggestedStatus } from '@shared/email-status';
import type { Status } from '@shared/types';
import { STATUSES } from '@shared/types';
import { cleanTitle, norm } from '@shared/text';
import type { Db } from './db';
import type { EmailKind, Job } from './db/schema';
import { emails, gmailMessages, interviewInvitationDecisions, jobs, mcpProposals } from './db/schema';
import { shortDate } from './dates';
import type { EmailOutcome } from './email-kinds';
import { requireConnection, type Connection } from './gmail-connection';
import { guessCompany, guessRole, statedEmployer } from './guess';
import { addJob, findDuplicate, isSent, seeMail, setReplyStatus, setStatus, writeJobs } from './jobs';
import { companyGroupKey, isNewApplication, matchMail, namesAgree, REAPPLICATION_DAYS, rolesAgree, searchableCompany } from './mail-match';
import { clearNoResponse } from './no-response-db';
import { findMeaning, isAutomatedSender, isNoise, mentionsJob } from './keywords';
import { errorLabel } from './mcp/errors';
import type { Judge, JudgedEmail, Sorting, Verdict } from './judge';
import { byWords, currentJudge, sortingSettings } from './judge';
import { isClosed } from './stages';

export interface IncomingEmail {
  id: string;
  from: string;
  subject: string;
  text: string;
  receivedAt: Date;
}

const containsWords = (text: string, words: string) => ` ${text} `.includes(` ${words} `);

type MatchableJob = Pick<Job, 'id' | 'company' | 'title' | 'status' | 'appliedAt'>;
export type Company = { job: MatchableJob; key: string };

export async function loadCompanies(db: Db): Promise<Company[]> {
  const active = await db.select({
    id: jobs.id, company: jobs.company, title: jobs.title, status: jobs.status, appliedAt: jobs.appliedAt,
  }).from(jobs).where(isNull(jobs.deletedAt)).orderBy(desc(jobs.updatedAt));
  return active.map((job) => ({ job, key: searchableCompany(job.company, job.title) })).filter((company) => company.key);
}

/** The one job an email is about, or null when several fit equally. */
function pickJob(found: MatchableJob[], email: IncomingEmail): MatchableJob | null {
  if (found.length === 1) return found[0];
  const text = norm(`${email.subject} ${email.text}`);
  const named = found.filter((j) => j.title && containsWords(text, norm(cleanTitle(j.title))));
  if (named.length === 1) return named[0];
  // When the email names a shorter/longer role variant (e.g. "Full-Stack Engineer" for "Senior Full-Stack Engineer"),
  // let rolesAgree disambiguate if it uniquely identifies one job.
  const guessed = guessRole(email, found[0]!.company);
  if (guessed) {
    const byRole = found.filter((j) => j.title && rolesAgree(guessed, j.title));
    if (byRole.length === 1) return byRole[0];
  }
  const open = found.filter((j) => !isClosed(j.status));
  if (open.length === 1) return open[0];
  // Among multiple open jobs at the same company, an unsent saved job should not block the one actually applied to.
  const openSent = open.filter((j) => isSent(j.status));
  return openSent.length === 1 ? openSent[0] : null;
}

const isLater = (next: Status, current: Status) => STATUSES.indexOf(next) > STATUSES.indexOf(current);

const EXCERPT_CHARS = 600;

/** How far back job emails are looked for, and how long they're kept unless filed under a job. */
export const KEEP_DAYS = 365;

/**
 * Deletes emails not filed under a job: replies waiting, applications found and ignored mail.
 * All of them, or only those received before a moment. Filed emails stay with their job, a deleted
 * one included, so undoing the delete brings them back.
 */
export async function deleteUnfiledEmails(db: Db, receivedBefore?: Date): Promise<void> {
  await db.delete(emails).where(and(
    or(ne(emails.state, 'accepted'), isNull(emails.jobId)),
    receivedBefore && lt(emails.receivedAt, receivedBefore),
  ));
}

/**
 * What disconnecting removes. The downloaded mail goes first: that waits for a run that is storing
 * an email from it, so the second delete sees that email too.
 */
export async function deleteMail(db: Db): Promise<void> {
  // The ids of erased emails stay, with nothing else, so reconnecting doesn't bring them back.
  await db.delete(gmailMessages).where(isNull(gmailMessages.erasedAt));
  await db.delete(interviewInvitationDecisions);
  await deleteUnfiledEmails(db);
}

/** Where an email being filed came from. Both keep mail from being stored after a disconnect. */
interface Origin {
  /** Read from the cache: stored only while it is still cached. */
  cached?: boolean;
  /** The connection of the sync run that downloaded it: stored only while that one stands. */
  connection?: Connection;
}

interface FilingOptions extends Origin {
  /** Also look for an application to a company that isn't on the board. */
  discover?: boolean;
  /** Whether the email carries a calendar invitation. Asked only about mail that is about to be stored. */
  invited?: () => Promise<boolean>;
}

/** Whether the downloaded mail is still here. Disconnecting removes it, and erasing its job blanks it. */
async function isCached(db: Db, id: string): Promise<boolean> {
  return (await db.$count(gmailMessages, eq(gmailMessages.id, id))) > 0;
}

/**
 * Locks a job an email is about to be linked to, and says whether it is still on the board: not in Trash and
 * not erased. A job read before the lock may have left since, and nothing may be linked to it then.
 */
async function lockBoardJob(tx: Db, id: string): Promise<boolean> {
  const [job] = await tx.select({ id: jobs.id }).from(jobs)
    .where(and(eq(jobs.id, id), isNull(jobs.deletedAt), isNull(jobs.purgedAt))).for('share');
  return !!job;
}

/**
 * Stores an email once, and says whether it did. Disconnecting deletes the cache first, and erasing a job
 * blanks the cache row of each of its emails, so a run that is already reading the mail can't put an email
 * back afterwards.
 *
 * It runs under writeJobs (jobs.ts), which holds the advisory lock and documents the lock order: connection,
 * job, downloaded mail, then email. tests/data/ pins the order of the statements.
 */
function storeEmail(db: Db, row: typeof emails.$inferInsert, { cached, connection }: Origin): Promise<boolean> {
  return writeJobs(db, async (tx) => {
    if (connection) await requireConnection(tx, connection);
    // The job can be deleted or erased while the email is being judged. Nothing is stored under it then.
    if (row.jobId && !(await lockBoardJob(tx, row.jobId))) return false;
    if (cached) {
      const [message] = await tx.select({ id: gmailMessages.id }).from(gmailMessages)
        .where(and(eq(gmailMessages.id, row.id), isNull(gmailMessages.erasedAt))).for('share');
      if (!message) return false;
    }
    const inserted = await tx.insert(emails).values(row).onConflictDoNothing().returning({ id: emails.id });
    // A new rejection is a status event the owner should see, even when the job is already rejected.
    if (inserted.length && row.jobId && row.state === 'accepted' && row.kind === 'rejected') {
      await setReplyStatus(tx, row.jobId, 'rejected', row.receivedAt, { onlyWhenStatus: 'rejected' });
    }
    // A reply matched to this job is real, whether it waits for the owner or was filed quietly.
    if (inserted.length && row.jobId && (row.state === 'pending' || row.state === 'accepted')) {
      await clearNoResponse(tx, row.jobId);
    }
    return inserted.length > 0;
  });
}

/** The stored excerpt stopped at the cap, so the rest of the message is only in Gmail. */
export function isPartialExcerpt(excerpt: string): boolean {
  return excerpt.length >= EXCERPT_CHARS;
}

export type Outcome = 'duplicate' | 'no_match' | 'dismissed' | 'found' | 'linked' | 'needs_review';

const UNSORTED: Verdict = { kind: 'unsorted', phrase: '', judgedBy: '', confidence: null, reason: '' };
const UNREACHED = 'The AI model couldn’t be reached, so this wasn’t sorted.';

/** What word matching reads, or null when it's off. It can't be off when it is the judge. */
function readWords(sorting: Sorting, judge: Judge, input: JudgedEmail): Promise<Verdict> | null {
  return sorting.wordMatchingEnabled || judge === byWords ? byWords(input, sorting.wordRules) : null;
}

/**
 * Asks the judge. When the model can't be reached, word matching's reading stands in; with word
 * matching off there is none, and the answer is null.
 */
async function judgeEmail(judge: Judge, input: JudgedEmail, words: Verdict | null): Promise<Verdict | null> {
  if (judge === byWords && words) return words;
  try {
    return await judge(input);
  } catch (error) {
    console.error(
      words ? 'The AI judge failed, using word matching:' : 'The AI judge failed, leaving the email unsorted:',
      error instanceof Error ? error.message : error,
    );
    return words;
  }
}

/** Word matching found a phrase that means something else than what was filed. */
export function contradicts(email: { kind: EmailKind; wordsKind: EmailKind | null }): boolean {
  return email.wordsKind !== null && email.wordsKind !== email.kind;
}

/** Two readings of the email disagree, so it always waits for the owner to look at it on its own. */
export function disputed(email: { kind: EmailKind; wordsKind: EmailKind | null; invited: boolean }): boolean {
  return contradicts(email) || inviteDisagrees(email);
}

/**
 * Stores an email about a tracked job as a suggestion. Never changes a job's status by itself.
 * Only emails that name a company on the list reach the judge: discovery reads the rest with word
 * matching, on this server.
 */
export async function fileEmail(
  db: Db,
  email: IncomingEmail,
  judge: Judge = byWords,
  options: FilingOptions & { sorting?: Sorting; companies?: Company[] } = {},
): Promise<Outcome> {
  const sorting = options.sorting ?? (await sortingSettings(db));
  const companies = options.companies ?? (await loadCompanies(db));
  return fileAgainstCompanies(db, email, companies, judge, sorting, options);
}

async function fileAgainstCompanies(
  db: Db, email: IncomingEmail, companies: Company[], judge: Judge, sorting: Sorting,
  { discover, invited: readInvited = async () => false, ...origin }: FilingOptions,
): Promise<Outcome> {
  // Automated noise is neither filed nor judged, so it costs no model call.
  if (isNoise(email, sorting.wordRules)) return 'no_match';
  const match = matchMail(companies, email, statedEmployer(email));
  // Automated senders with no sender match and no job wording are never shown or judged.
  if (isAutomatedSender(email.from) && !match.senderMatched && !mentionsJob(email, sorting.wordRules)) return 'no_match';
  const { found, isSender } = match;
  // A stated employer claims the email only for its own jobs; otherwise discovery handles it.
  if (!found.length) return discover ? discoverApplication(db, email, sorting, readInvited, origin) : 'no_match';
  if (await db.$count(emails, eq(emails.id, email.id))) return 'duplicate';
  // If this cached message was disconnected/erased since the batch was loaded, never send it to an external judge.
  if (origin.cached && judge !== byWords && !(await isCached(db, email.id))) return 'no_match';

  const job = pickJob(found, email);
  const named = job ?? found[0];
  const input = { from: email.from, subject: email.subject, text: email.text, job: named.title ? `${named.company}, ${named.title}` : named.company };
  // Word matching checks the model's answer, unless the owner turned it off.
  const words = await readWords(sorting, judge, input);
  const answer = await judgeEmail(judge, input, words);
  // Nothing could read it: show it, rather than lose a reply to an outage.
  const verdict = answer ?? { ...UNSORTED, reason: UNREACHED };
  const wordsKind = words?.phrase ? (words.kind as EmailKind) : null;
  // Without a known phrase, only the company's own emails are worth showing. A model decides itself.
  if (answer && !verdict.judgedBy && verdict.kind === 'unsorted' && !isSender) return 'no_match';

  // Set aside only when word matching agrees there's nothing in it.
  const dismissed = verdict.kind === 'unrelated' && !wordsKind;
  const kind: EmailKind = verdict.kind === 'unrelated' ? 'unsorted' : verdict.kind;
  const invited = await readInvited();
  const needsLook = disputed({ kind, wordsKind, invited });
  // A fresh receipt for a company whose applications were sent more than 14 days ago is a new one.
  if (kind === 'received' && !needsLook && isNewApplication(kind, email.receivedAt, found)) {
    const company = match.statedEmployer || named.company || guessCompany(email);
    const stored = await storeEmail(db, {
      id: email.id,
      from: email.from,
      subject: email.subject,
      excerpt: email.text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS),
      receivedAt: email.receivedAt,
      kind,
      phrase: words?.phrase ?? '',
      wordsKind,
      judgedBy: verdict.judgedBy,
      confidence: verdict.confidence,
      reason: verdict.reason,
      invited,
      jobId: null,
      company,
      role: guessRole(email, company),
      state: 'found',
    }, origin);
    return stored ? 'found' : 'duplicate';
  }
  const next = suggestedStatus({ kind, invited });
  // A receipt or rejection the job's status already covers has nothing to decide, so file it,
  // unless word matching reads it differently or the email carries an invitation.
  const settled =
    !!job && !needsLook && (kind === 'received' || kind === 'rejected') && !!next && !isLater(next, job.status);
  const stored = await storeEmail(db, {
    id: email.id,
    from: email.from,
    subject: email.subject,
    excerpt: email.text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS),
    receivedAt: email.receivedAt,
    kind,
    phrase: words?.phrase ?? '',
    wordsKind,
    judgedBy: verdict.judgedBy,
    confidence: verdict.confidence,
    reason: verdict.reason,
    invited,
    jobId: job?.id ?? null,
    // A dismissed email is kept as ignored, so it isn't judged again each time a job changes.
    state: dismissed ? 'ignored' : settled ? 'accepted' : 'pending',
  }, origin);
  if (!stored) return 'duplicate';
  return dismissed ? 'dismissed' : settled ? 'linked' : 'needs_review';
}

/**
 * An email about an application to a company that isn't on the board: kept as found, with the
 * company and role it seems to be for, so the owner can add the job in one step.
 *
 * It names no listed company, so it is never sent to a model: only word matching reads it, with the
 * owner's rules, whichever judge is chosen and even with word matching switched off for replies.
 */
async function discoverApplication(
  db: Db, email: IncomingEmail, sorting: Sorting, readInvited: () => Promise<boolean>, origin: Origin,
): Promise<Outcome> {
  const row = readApplication(email, sorting);
  if (!row) return 'no_match';
  const stored = await storeEmail(db, { ...row, invited: await readInvited() }, origin);
  return stored ? 'found' : 'duplicate';
}

/** The found application an email to a company off the board is about, or null without a clear sign of one. */
function readApplication(email: IncomingEmail, sorting: Sorting) {
  // Only clear signs of an application: a receipt, interview, offer or rejection.
  const meaning = findMeaning(`${email.subject}\n${email.text}`, email.subject, sorting.wordRules);
  if (!meaning) return null;
  const company = guessCompany(email);
  return {
    id: email.id,
    from: email.from,
    subject: email.subject,
    excerpt: email.text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS),
    receivedAt: email.receivedAt,
    kind: meaning.meaning,
    phrase: meaning.phrase,
    wordsKind: meaning.meaning,
    jobId: null,
    company,
    role: guessRole(email, company),
    state: 'found',
  } satisfies typeof emails.$inferInsert;
}

export interface RereadReport {
  dryRun: boolean;
  /** Downloaded emails that were never filed. */
  scanned: number;
  /** Left alone because they name a company on the board. */
  onBoard: number;
  /** Emails that read as an application now. */
  emails: number;
  /** Rows they would add to Found in your email, beyond the ones already there. */
  newApplications: number;
  /** Emails written. Always 0 in a dry run, or when there were more new applications than allowed. */
  stored: number;
  refused: boolean;
}

/**
 * Reads downloaded mail that was never filed once more, after the word lists learned something. It only adds
 * applications to Found in your email: no job, status or filed email changes, and no model is asked. Mail that
 * names a company on the board is left alone. An email it stored is filed, so a second run finds nothing.
 */
export async function rereadUnfiled(
  db: Db, { apply = false, limit = 40, now = new Date() }: { apply?: boolean; limit?: number; now?: Date } = {},
): Promise<RereadReport> {
  const messages = await db
    .select({ message: gmailMessages })
    .from(gmailMessages)
    .leftJoin(emails, eq(emails.id, gmailMessages.id))
    .where(and(
      isNull(emails.id), isNotNull(gmailMessages.fetchedAt), isNull(gmailMessages.erasedAt),
      or(ne(gmailMessages.subject, ''), ne(gmailMessages.text, '')),
      gte(gmailMessages.receivedAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)),
    ))
    .orderBy(asc(gmailMessages.receivedAt), asc(gmailMessages.id));
  const companies = await loadCompanies(db);
  const sorting = await sortingSettings(db);
  const report: RereadReport = {
    dryRun: !apply, scanned: messages.length, onBoard: 0, emails: 0, newApplications: 0, stored: 0, refused: false,
  };
  const rows: (typeof emails.$inferInsert & { id: string })[] = [];
  for (const { message: { receivedAt, ...message } } of messages) {
    if (!receivedAt) continue;
    const email = { ...message, receivedAt };
    if (isNoise(email, sorting.wordRules)) continue;
    if (matchMail(companies, email, statedEmployer(email)).found.length) {
      report.onBoard++;
      continue;
    }
    // A phrase is job wording, so the check fileAgainstCompanies makes for automated senders is covered.
    const row = readApplication(email, sorting);
    if (row) rows.push({ ...row, invited: message.invited });
  }
  const waiting = await db.select({ id: emails.id, company: emails.company }).from(emails).where(eq(emails.state, 'found'));
  const shown = new Set(waiting.map(foundGroupKey));
  report.emails = rows.length;
  report.newApplications = new Set(rows.map((row) => foundGroupKey({ id: row.id, company: row.company ?? '' })).filter((key) => !shown.has(key))).size;
  report.refused = apply && report.newApplications > limit;
  if (!apply || report.refused) return report;
  for (const row of rows) if (await storeEmail(db, row, { cached: true })) report.stored++;
  return report;
}

/**
 * Matches cached emails that no job claimed yet against the current job list, without asking
 * Gmail again. Run after jobs are added or renamed. Returns how many were filed.
 */
export async function rematchCached(db: Db, now = new Date(), judge: Judge = byWords): Promise<number> {
  const since = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  const unclaimed = await db
    .select({ message: gmailMessages })
    .from(gmailMessages)
    .leftJoin(emails, eq(emails.id, gmailMessages.id))
    .where(and(
      isNull(emails.id),
      isNotNull(gmailMessages.fetchedAt),
      isNull(gmailMessages.erasedAt),
      gte(gmailMessages.receivedAt, since),
      or(ne(gmailMessages.from, ''), ne(gmailMessages.subject, ''), ne(gmailMessages.text, '')),
    ));
  const sorting = await sortingSettings(db);
  const companies = unclaimed.length ? await loadCompanies(db) : [];
  let filed = 0;
  for (const { message: { receivedAt, ...message } } of unclaimed) {
    if (!receivedAt) continue;
    const outcome = await fileAgainstCompanies(db, { ...message, receivedAt }, companies, judge, sorting, {
      discover: false, cached: true, invited: async () => message.invited,
    });
    if (outcome === 'linked' || outcome === 'needs_review' || outcome === 'found') filed++;
  }
  // Applications found earlier whose company is on the board now become replies to check.
  const jobsNow = await loadCompanies(db);
  const separated = await separatedEmails(db);
  for (const email of await db.select().from(emails).where(eq(emails.state, 'found'))) {
    const mail = { ...email, text: `${email.company}\n${email.excerpt}` };
    // The company found earlier is the employer read from this email, so a job at it claims the email first.
    const named = email.company ? jobsNow.filter(({ job }) => namesAgree(job.company, email.company)).map(({ job }) => job) : [];
    const found = named.length ? named : matchMail(jobsNow, mail, statedEmployer(mail)).found;
    // Noise found before this filter existed stays where it is.
    if (!found.length || isNoise(mail, sorting.wordRules)) continue;
    // A found receipt after an older application is a new one, never a reply to the old job.
    if (email.kind === 'received' && isNewApplication(email.kind, email.receivedAt, found)) continue;
    const job = pickJob(found, mail);
    // A receipt says nothing new about a job already sent, so it is filed like one that arrives now. One that names
    // another role, or that the owner kept apart from the suggestion, is still theirs to place.
    const settled = !!job && isReceipt(email) && isSent(job.status) && rolesAgree(email.role, job.title) && !separated.has(email.id);
    if (await linkFound(db, email.id, job?.id ?? null, now, settled)) filed++;
  }
  return filed;
}

/**
 * Files the mail that waited while a restored job was in Trash. A failed match doesn't fail the restore, which
 * is already saved: the mail stays cached for the next match.
 */
export async function rematchAfterRestore(db: Db, restored: string[]): Promise<void> {
  if (!restored.length) return;
  await currentJudge(db)
    .then((judge) => rematchCached(db, undefined, judge))
    .catch((error) => console.error('Could not match cached mail after restoring from Trash:', errorLabel(error)));
}

/** A plain receipt: nothing in it disagrees, and it asks nothing of the owner. */
const isReceipt = (email: { kind: EmailKind; wordsKind: EmailKind | null; invited: boolean }) =>
  email.kind === 'received' && !email.invited && !disputed(email);

/** Emails the owner said are not the receipt of the application an agent suggested. */
async function separatedEmails(db: Db): Promise<Set<string>> {
  const rows = await db.select({ ids: mcpProposals.separated }).from(mcpProposals)
    .where(sql`jsonb_array_length(${mcpProposals.separated}) > 0`);
  return new Set(rows.flatMap((row) => row.ids));
}

/** Files the receipts of an application the owner, or their setting, just accepted. Anything else stays where it is. */
export async function fileReceipts(tx: Db, ids: string[], jobId: string): Promise<void> {
  if (!ids.length) return;
  const rows = await tx
    .select({ id: emails.id, kind: emails.kind, wordsKind: emails.wordsKind, invited: emails.invited })
    .from(emails).where(and(inArray(emails.id, ids), eq(emails.state, 'found'))).orderBy(emails.id).for('update');
  const receipts = rows.filter(isReceipt).map((row) => row.id);
  if (!receipts.length) return;
  await tx.update(emails).set({ state: 'accepted', jobId }).where(inArray(emails.id, receipts));
  await seeMail(tx, jobId, receipts);
  await clearNoResponse(tx, jobId);
}

/**
 * Turns a found application into a reply to check, or files it when there is nothing to check, and says whether it did. Under writeJobs, because adding the
 * same application (addFoundJob) locks the email and then the job, the reverse of the order here.
 */
function linkFound(db: Db, emailId: string, jobId: string | null, now: Date, settled: boolean): Promise<boolean> {
  return writeJobs(db, async (tx) => {
    if (jobId && !(await lockBoardJob(tx, jobId))) return false;
    const linked = await tx
      .update(emails)
      // Linking it to a job is when the owner can first see it there, so that is when it was filed.
      .set({ state: settled ? 'accepted' : 'pending', jobId, ...(jobId && { filedAt: now }) })
      .where(and(eq(emails.id, emailId), eq(emails.state, 'found')))
      .returning({ id: emails.id });
    if (linked.length && jobId) await clearNoResponse(tx, jobId);
    return linked.length > 0;
  });
}

/**
 * Asks the judge again about replies still waiting for you, using the cached full text when
 * there is one. They stay waiting: nothing is filed or set aside. Returns what changed.
 */
export async function rejudgePending(db: Db, judge: Judge) {
  const waiting = await db
    .select({ email: emails, text: gmailMessages.text, job: jobs })
    .from(emails)
    .leftJoin(gmailMessages, eq(gmailMessages.id, emails.id))
    .leftJoin(jobs, eq(jobs.id, emails.jobId))
    .where(eq(emails.state, 'pending'));
  const sorting = await sortingSettings(db);
  const results = [];
  for (const { email, text, job } of waiting) {
    const input = {
      from: email.from,
      subject: email.subject,
      text: text || email.excerpt,
      job: job ? (job.title ? `${job.company}, ${job.title}` : job.company) : 'unknown',
    };
    // Mail from a sender the owner now ignores isn't sent to a model again.
    if (isNoise(email, sorting.wordRules)) continue;
    // Automated mail with no job wording is never sent to a model again either.
    if (isAutomatedSender(email.from) && !mentionsJob({ subject: email.subject, text: input.text }, sorting.wordRules)) continue;
    const words = await readWords(sorting, judge, input);
    const verdict = judge === byWords && words ? words : await judge(input);
    const kind: EmailKind = verdict.kind === 'unrelated' ? 'unsorted' : verdict.kind;
    const wordsKind = words?.phrase ? (words.kind as EmailKind) : null;
    await db
      .update(emails)
      .set({
        kind,
        phrase: words?.phrase ?? '',
        wordsKind,
        judgedBy: verdict.judgedBy,
        confidence: verdict.confidence,
        reason: verdict.kind === 'unrelated' ? `${verdict.judgedBy} thinks this isn’t about the application.` : verdict.reason,
      })
      .where(and(eq(emails.id, email.id), eq(emails.state, 'pending')));
    results.push({ id: email.id, before: email.kind, verdict: verdict.kind, confidence: verdict.confidence, wordsKind });
  }
  return results;
}

/**
 * Looks through emails downloaded earlier for applications not on the board, a few at a time.
 * Each email is checked once. Returns how many were checked and how many are left.
 */
export async function discoverCached(db: Db, judge: Judge, limit = 40, now = new Date()) {
  const since = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  const unchecked = and(
    isNotNull(gmailMessages.fetchedAt),
    isNull(gmailMessages.erasedAt),
    isNull(gmailMessages.judgedAt),
    ne(gmailMessages.text, ''),
    gte(gmailMessages.receivedAt, since),
    isNull(emails.id),
  );
  const batch = await db
    .select({ message: gmailMessages })
    .from(gmailMessages)
    .leftJoin(emails, eq(emails.id, gmailMessages.id))
    .where(unchecked)
    .orderBy(desc(gmailMessages.receivedAt))
    .limit(limit);
  const companies = batch.length ? await loadCompanies(db) : [];
  const sorting = await sortingSettings(db);
  let found = 0;
  let checked = 0;
  const judgedIds: string[] = [];
  for (const { message: { receivedAt, ...message } } of batch) {
    if (!receivedAt) continue;
    const outcome = await fileAgainstCompanies(db, { ...message, receivedAt }, companies, judge, sorting, {
      discover: true, cached: true, invited: async () => message.invited,
    });
    checked++;
    if (outcome === 'found') found++;
    judgedIds.push(message.id);
  }
  if (judgedIds.length) {
    await db.update(gmailMessages).set({ judgedAt: now }).where(inArray(gmailMessages.id, judgedIds));
  }
  const [{ left }] = await db
    .select({ left: sql<number>`count(*)::int` })
    .from(gmailMessages)
    .leftJoin(emails, eq(emails.id, gmailMessages.id))
    .where(unchecked);
  return { checked, found, left };
}

export interface FoundApplication {
  key: string;
  company: string;
  role: string;
  status: Status;
  ids: string[];
  first: Date;
  last: Date;
  subject: string;
  subjects: string[];
  /** Every role its emails name. */
  roles: string[];
  /** Nothing but plain receipts, so it asks nothing beyond being added. */
  receipt: boolean;
  /** Two readings of one of its emails disagree. */
  disputed: boolean;
  /** One of its emails reads as closed or received while it carries a calendar invitation. */
  inviteDisagrees: boolean;
}

/** One email of a found application, as the review shows it. No model reason: that can be long. */
export interface FoundEmail {
  id: string;
  from: string;
  subject: string;
  excerpt: string;
  /** The excerpt hit the stored limit, so Gmail has the rest. */
  partial: boolean;
  when: string;
  iso: string;
  kind: EmailKind;
  wordsKind: EmailKind | null;
  phrase: string;
  invited: boolean;
}

/**
 * The emails behind one found application, newest first. Only rows still waiting as found are
 * returned, so an email decided in another tab shows up as missing instead of as stale evidence.
 * The determining email is the same one addFoundJob uses: the last in (receivedAt, id) order.
 */
export async function foundEmailEvidence(db: Db, ids: string[]): Promise<{ messages: FoundEmail[]; deciding: string | null }> {
  const rows = await db
    .select({
      id: emails.id,
      from: emails.from,
      subject: emails.subject,
      excerpt: emails.excerpt,
      receivedAt: emails.receivedAt,
      kind: emails.kind,
      wordsKind: emails.wordsKind,
      phrase: emails.phrase,
      invited: emails.invited,
    })
    .from(emails)
    .where(and(inArray(emails.id, ids), eq(emails.state, 'found')))
    .orderBy(desc(emails.receivedAt), desc(emails.id));
  return {
    messages: rows.map((email) => ({
      ...email,
      partial: isPartialExcerpt(email.excerpt),
      when: shortDate(email.receivedAt),
      iso: email.receivedAt.toISOString(),
    })),
    deciding: rows[0]?.id ?? null,
  };
}

/** Applications found in the mail that aren't on the board, one per company, newest first. */
export async function foundApplications(db: Db): Promise<FoundApplication[]> {
  const rows = await db.select({
    id: emails.id,
    company: emails.company,
    role: emails.role,
    kind: emails.kind,
    wordsKind: emails.wordsKind,
    invited: emails.invited,
    receivedAt: emails.receivedAt,
    subject: emails.subject,
  }).from(emails).where(eq(emails.state, 'found')).orderBy(asc(emails.receivedAt), asc(emails.id));
  return groupFoundEmails(rows).map((group) => ({
    key: group.key,
    company: group.company,
    role: group.role,
    status: group.status,
    ids: group.ids,
    first: group.first,
    last: group.last,
    subject: group.rows[group.rows.length - 1]!.subject,
    subjects: group.rows.map((row) => row.subject),
    roles: [...new Set(group.rows.map((row) => row.role).filter(Boolean))],
    receipt: group.rows.every(isReceipt),
    disputed: group.rows.some(disputed),
    inviteDisagrees: group.rows.some(inviteDisagrees),
  }));
}

/** How many found applications wait, grouped as foundApplications groups them. */
export async function foundApplicationCount(db: Db): Promise<number> {
  const rows = await db.select({ id: emails.id, company: emails.company }).from(emails).where(eq(emails.state, 'found'));
  return new Set(rows.map(foundGroupKey)).size;
}

/** One ignored application, grouped the way the review shows a found one. */
export interface IgnoredApplication {
  key: string;
  company: string;
  role: string;
  ids: string[];
  last: Date;
  subject: string;
}

/**
 * Applications the owner set aside from Found in your email, newest first. Emails word matching
 * dismissed are not applications and stay out; so does anything without a company to look for.
 */
export async function ignoredApplications(db: Db): Promise<IgnoredApplication[]> {
  const rows = await db.select({
    id: emails.id, company: emails.company, role: emails.role, receivedAt: emails.receivedAt, subject: emails.subject,
  }).from(emails)
    .where(and(eq(emails.state, 'ignored'), ne(emails.company, ''), ne(emails.kind, 'unsorted')))
    .orderBy(asc(emails.receivedAt), asc(emails.id));
  const groups = new Map<string, IgnoredApplication>();
  for (const email of rows) {
    const key = companyGroupKey(email.company);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        key, company: email.company, role: email.role, ids: [email.id],
        last: email.receivedAt, subject: email.subject,
      });
      continue;
    }
    Object.assign(group, { last: email.receivedAt, subject: email.subject, role: group.role || email.role });
    group.ids.push(email.id);
  }
  return [...groups.values()].sort((a, b) => b.last.getTime() - a.last.getTime());
}

/** One row of waiting mail that belongs to a found application. */
export interface FoundEmailRow {
  id: string;
  company: string;
  role: string;
  kind: EmailKind;
  invited: boolean;
  receivedAt: Date;
}

/** A found application's emails after grouping by company, the way Today shows them. */
export interface FoundEmailGroup<T extends FoundEmailRow> {
  key: string;
  company: string;
  role: string;
  /** The latest email's meaning, which sets the application's status. */
  kind: EmailKind;
  status: Status;
  ids: string[];
  first: Date;
  last: Date;
  rows: T[];
}

const foundGroupKey = (email: { id: string; company: string }) => companyGroupKey(email.company) || `email:${email.id}`;

/**
 * Groups found emails by company (or by email id when the company is unknown), newest last, in the order
 * they arrived. Today and the notifications endpoint both read this, so they never disagree.
 */
export function groupFoundEmails<T extends FoundEmailRow>(rows: readonly T[]): FoundEmailGroup<T>[] {
  const groups = new Map<string, FoundEmailGroup<T>>();
  for (const email of rows) {
    const key = foundGroupKey(email);
    const status = suggestedStatus(email) ?? 'applied';
    const kind = settledKind(email);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        key,
        company: email.company,
        role: email.role,
        kind,
        status,
        ids: [email.id],
        first: email.receivedAt,
        last: email.receivedAt,
        rows: [email],
      });
      continue;
    }
    // The latest email says where the application stands.
    Object.assign(group, { status, kind, last: email.receivedAt, role: group.role || email.role });
    group.ids.push(email.id);
    group.rows.push(email);
  }
  return [...groups.values()].sort((a, b) => b.last.getTime() - a.last.getTime());
}

/** Puts a found application on the board, at the stage its latest email shows, and files its emails there. */
export async function addFound(db: Db, ids: string[], company: string, role: string): Promise<string | null> {
  // The owner chose this found application, so it can be a second application at the same company.
  return (await addFoundJob(db, ids, company, role, true))?.id ?? null;
}

/**
 * The job that mail without a role belongs to: the only one on the board at that company. Such mail is
 * mostly a platform's follow-up, and a job made from it would copy the application. With several jobs
 * there it can't be told which one is meant, and mail sent long before the application is about another.
 */
async function onlyApplication(
  tx: Db, company: string, first: { kind: EmailKind; receivedAt: Date }, last: { receivedAt: Date },
): Promise<string | null> {
  const live = await tx.select({ id: jobs.id, company: jobs.company, appliedAt: jobs.appliedAt })
    .from(jobs).where(isNull(jobs.deletedAt));
  const there = live.filter((job) => namesAgree(job.company, company));
  const [job] = there;
  if (!job || there.length > 1 || isNewApplication(first.kind, first.receivedAt, there)) return null;
  const earlier = !!job.appliedAt && last.receivedAt.getTime() < job.appliedAt.getTime() - REAPPLICATION_DAYS * 86_400_000;
  return earlier ? null : job.id;
}

/** Like addFound, and says whether the job is new or was already on the board. Job and emails commit together. */
export function addFoundJob(
  db: Db, ids: string[], company: string, role: string, allowDuplicate = false, statusOverride?: EmailOutcome,
): Promise<{ id: string; created: boolean } | null> {
  return writeJobs(db, async (tx) => {
    const rows = await tx
      .select({ id: emails.id, kind: emails.kind, invited: emails.invited, receivedAt: emails.receivedAt })
      .from(emails)
      .where(and(inArray(emails.id, ids), eq(emails.state, 'found')))
      .orderBy(asc(emails.receivedAt), asc(emails.id))
      .for('update');
    if (!rows.length) return null;
    const first = rows[0];
    const last = rows[rows.length - 1];
    // A second application is a new job only when the one already on the board was sent more than
    // 14 days before this receipt; otherwise adding it moves an unsent job or joins the same one.
    let keepSeparate = allowDuplicate;
    if (allowDuplicate) {
      const twin = await findDuplicate(tx, '', company, role);
      keepSeparate = !!twin && isNewApplication(first.kind, first.receivedAt, [twin]);
    }
    const joined = role.trim() ? null : await onlyApplication(tx, company, first, last);
    const { id, existed } = joined ? { id: joined, existed: true } : await addJob(
      tx,
      { company, title: role, location: '', url: '', notes: '', appliedAt: first.receivedAt },
      'applied',
      undefined,
      keepSeparate,
    );
    const status = statusOverride ?? suggestedStatus(last);
    // A new job is exactly this application; an existing one may be a different one at the same company.
    const live = existed
      ? (await tx.select({ status: jobs.status, appliedAt: jobs.appliedAt }).from(jobs).where(eq(jobs.id, id)))[0]
      : { status: 'applied' as const, appliedAt: first.receivedAt };
    // A found application only moves a job forward, and only from its own time: an older
    // application at the same company must not undo a later one's stage.
    const advances = !!status && !!live && isLater(status, live.status)
      && (!live.appliedAt || last.receivedAt >= live.appliedAt);
    if (advances) {
      let appliedAt = live.appliedAt;
      // A job only saved until now was sent with the first of these emails, so its history starts there.
      if (!isSent(live.status)) {
        appliedAt = first.receivedAt;
        await setStatus(tx, id, 'applied', appliedAt);
      }
      // One email can give both the application and its answer. Events at the same moment have no
      // order, so the answer is stamped just after.
      if (status !== 'applied') {
        const at = appliedAt && last.receivedAt <= appliedAt ? new Date(appliedAt.getTime() + 1) : last.receivedAt;
        await setStatus(tx, id, status, at);
      }
    }
    await tx
      .update(emails)
      .set({ state: 'accepted', jobId: id })
      .where(inArray(emails.id, rows.map((r) => r.id)));
    // The owner just read these emails to add the job, so they are not new to them.
    await seeMail(tx, id, rows.map((r) => r.id));
    await clearNoResponse(tx, id);
    return { id, created: !existed };
  });
}

export async function ignoreFound(db: Db, ids: string[]): Promise<void> {
  await db.update(emails).set({ state: 'ignored' }).where(and(inArray(emails.id, ids), eq(emails.state, 'found')));
}

export async function pendingEmails(db: Db) {
  const rows = await db.select({
    id: emails.id, from: emails.from, subject: emails.subject, excerpt: emails.excerpt, kind: emails.kind,
    jobId: emails.jobId, confidence: emails.confidence, reason: emails.reason, wordsKind: emails.wordsKind,
    phrase: emails.phrase, invited: emails.invited, receivedAt: emails.receivedAt, company: emails.company, role: emails.role,
  }).from(emails).where(eq(emails.state, 'pending')).orderBy(desc(emails.receivedAt), emails.id);
  return rows.map((email) => ({ ...email, partial: isPartialExcerpt(email.excerpt) }));
}

export function pendingEmailCount(db: Db): Promise<number> {
  return db.$count(emails, eq(emails.state, 'pending'));
}

/**
 * The write every acceptance shares, inside the caller's writeJobs transaction. Says whether it
 * filed the reply: one already decided, or for a job deleted since, is left alone. The caller
 * records what the owner saw with seeMail, once for all the replies it filed under a job.
 */
export async function fileReply(tx: Db, emailId: string, jobId: string, status: Status | null): Promise<{
  filed: boolean;
  change: { eventId: string; updatedAt: Date } | null;
}> {
  // A page drawn before the job was deleted or erased can still offer it. The email stays waiting.
  if (await tx.$count(jobs, and(eq(jobs.id, jobId), isNotNull(jobs.deletedAt)))) return { filed: false, change: null };
  const [email] = await tx
    .update(emails)
    .set({ state: 'accepted', jobId })
    .where(and(eq(emails.id, emailId), eq(emails.state, 'pending')))
    .returning({ receivedAt: emails.receivedAt });
  if (!email) return { filed: false, change: null };
  const change = status ? await setReplyStatus(tx, jobId, status, email.receivedAt) : null;
  // Accepting a reply under a job is real, even when it keeps the status as it is.
  await clearNoResponse(tx, jobId);
  return { filed: true, change };
}

/** Files an email under a job and applies the status the user confirmed. Null keeps the status. */
export async function acceptEmail(db: Db, emailId: string, jobId: string, status: Status | null): Promise<{ eventId: string; updatedAt: Date } | null> {
  return writeJobs(db, async (tx) => {
    const { filed, change } = await fileReply(tx, emailId, jobId, status);
    // The owner just decided this reply, so it must not stay marked as new on that job.
    if (filed) await seeMail(tx, jobId, [emailId]);
    return change;
  });
}
