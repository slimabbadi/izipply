import { and, desc, eq, isNull, lt, max, sql } from 'drizzle-orm';
import type { Db } from './db';
import { gmailAccount, gmailMessages, interviewInvitationDecisions, jobs } from './db/schema';
import type { Company } from './emails';
import { deleteUnfiledEmails, fileEmail, KEEP_DAYS, loadCompanies } from './emails';
import type { GmailMessage } from './gmail';
import { gmailMessage, readGmail } from './gmail';
import { requireConnection, sameConnection, Superseded, whileConnected } from './gmail-connection';
import { carriesInvitation, extractInvitations, saveInvitations } from './invitations';
import type { ParsedInvitation } from './invitations';
import { writeJobs } from './jobs';
import type { Judge } from './judge';
import { byWords, sortingSettings } from './judge';
import { JOB_WORDS, mentionsJob } from './keywords';

/** What the sync needs from Gmail. Tests pass a fake. */
export interface GmailClient {
  /** Ids of messages matching a Gmail search, one page at a time. */
  list(query: string, pageToken?: string): Promise<{ ids: string[]; nextPageToken?: string }>;
  /** One message in Gmail's format=full shape, or null when it was deleted meanwhile. */
  get(id: string): Promise<unknown>;
  /** One attachment's bytes as Gmail returns them. Optional so older fakes and clients keep working. */
  attachment?(messageId: string, attachmentId: string, signal?: AbortSignal): Promise<unknown>;
  /** Where Gmail's change history stands now. */
  historyId(): Promise<string>;
  /** Messages added since a point in the history. Throws HistoryGone when Gmail no longer has it. */
  history(
    startHistoryId: string,
    pageToken?: string,
  ): Promise<{ added: { id: string; labelIds: string[] }[]; historyId: string; nextPageToken?: string }>;
}

/** Gmail keeps its change history for about a week. Older starting points have to search again. */
export class HistoryGone extends Error {}

/** A problem to show in Settings. Nothing is lost: the queue waits for the next run. */
export class GmailProblem extends Error {
  /**
   * How long to leave Gmail alone, when it asked to slow down. `reauth` marks a token Google no
   * longer accepts, which only connecting again can fix.
   */
  constructor(message: string, readonly pauseMs = 0, readonly reauth = false) {
    super(message);
  }
}

export const JOB_QUERY = `-in:sent -in:chats -category:promotions -category:social {${JOB_WORDS}}`;
/** New mail with these labels is never downloaded. The same mail the search leaves out. */
const SKIPPED_LABELS = new Set(['SENT', 'DRAFT', 'CHAT', 'SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL']);


const DAY = 86_400_000;
/** Downloads per run. With a run every 2 minutes while mail waits, a year of job email clears within a day. */
export const DOWNLOADS_PER_RUN = 20;
/** Lists again a little before the last run, for mail Gmail indexes late. */
const OVERLAP = 60 * 60 * 1000;
const TEXT_CHARS = 4000;

export interface SyncResult {
  /** superseded: disconnected or connected anew while the run was going. */
  state: 'done' | 'not_connected' | 'paused' | 'problem' | 'superseded';
  listed: number;
  downloaded: number;
  filed: number;
  waiting: number;
}

interface Options {
  now?: Date;
  /** Decides what each email is. Word matching unless given. */
  judge?: Judge;
  /** Wait between downloads, so Gmail sees a trickle, not a burst. */
  pause?: () => Promise<void>;
  /** How long a calendar attachment may take before the invitation is ignored. */
  attachmentTimeoutMs?: number;
  /** Skip retention pruning on rapid backlog ticks; hourly/normal runs still prune. */
  skipPrune?: boolean;
}

const wait = (ms: number) => () => new Promise<void>((done) => setTimeout(done, ms));

/** Deletes what is past its time: downloaded mail, and emails not filed under a job. */
export async function pruneExpired(db: Db, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * DAY);
  await db.transaction(async (tx) => {
    await tx.delete(gmailMessages).where(lt(gmailMessages.receivedAt, cutoff));
    // Decisions whose invitation UID no longer has any facts go with the mail's 12-month retention.
    await tx.delete(interviewInvitationDecisions).where(sql`not exists (
      select 1 from interview_invitations
      where interview_invitations.uid = ${interviewInvitationDecisions.uid}
    )`);
    await deleteUnfiledEmails(tx, cutoff);
  });
}

/** How often one message may fail before it is set aside. High, because a run follows the last within seconds. */
export const MESSAGE_ATTEMPTS = 10;
/** Failures per message, kept by the one worker process: a restart only means a few more tries. */
const failures = new Map<string, number>();

/** Rises with every change to a job, a deletion included. */
async function jobsRevision(db: Db): Promise<number> {
  const [row] = await db.select({ revision: max(jobs.revision) }).from(jobs);
  return row?.revision ?? 0;
}

/**
 * One sync run: list what arrived since the last run, queue the new messages, download a few, and
 * file them. Gmail is only asked for messages not already in the cache.
 *
 * The Gmail client is made for the connection the run reads, and every step checks that it still
 * stands, so a run can't carry one mailbox's mail or progress into another.
 */
export async function syncGmail(
  db: Db,
  connect: (account: typeof gmailAccount.$inferSelect) => GmailClient,
  options: Options = {},
): Promise<SyncResult> {
  const now = options.now ?? new Date();
  const pause = options.pause ?? wait(250);
  const judge = options.judge ?? byWords;
  const result: SyncResult = { state: 'done', listed: 0, downloaded: 0, filed: 0, waiting: 0 };
  const [account] = await db.select().from(gmailAccount).limit(1);
  if (!account) {
    await pruneExpired(db, now);
    return { ...result, state: 'not_connected' };
  }
  if (account.pausedUntil && account.pausedUntil > now) return { ...result, state: 'paused' };
  const connected = <T>(write: (tx: Db) => Promise<T>) => whileConnected(db, account, write);
  const stillConnected = () => connected(async () => {});
  /** Saves progress on this run's connection only. */
  const save = async (values: Partial<typeof gmailAccount.$inferInsert>) => {
    const saved = await db.update(gmailAccount).set(values).where(sameConnection(account)).returning({ id: gmailAccount.id });
    return saved.length > 0;
  };
  const saveOrStop = async (values: Partial<typeof gmailAccount.$inferInsert>) => {
    if (!(await save(values))) throw new Superseded();
  };

  try {
    const gmail = connect(account);
    // Also for an empty page, so a run that lost its connection asks Gmail for no more.
    const queue = (ids: string[]) =>
      connected(async (tx) => {
        if (!ids.length) return;
        const added = await tx
          .insert(gmailMessages)
          .values(ids.map((id) => ({ id, queuedAt: now })))
          .onConflictDoNothing()
          .returning({ id: gmailMessages.id });
        result.listed += added.length;
      });

    let searchedFrom = account.searchedFrom;
    let caughtUp = false;
    if (account.historyId) {
      // Exactly what arrived since the last run. Only fails when the last run is over a week ago.
      try {
        let historyId = account.historyId;
        let pageToken: string | undefined;
        do {
          const page = await gmail.history(account.historyId, pageToken);
          await queue(page.added.filter((m) => !m.labelIds.some((l) => SKIPPED_LABELS.has(l))).map((m) => m.id));
          historyId = page.historyId;
          pageToken = page.nextPageToken;
        } while (pageToken);
        // This phase read Gmail, whatever the downloads after it do.
        await saveOrStop({ historyId, listedUntil: now, lastSuccessAt: now });
        caughtUp = true;
      } catch (error) {
        if (!(error instanceof HistoryGone)) throw error;
      }
    }
    if (!caughtUp) {
      // Read first, so mail arriving during the search is in the history next time.
      const historyId = await gmail.historyId();
      const from = account.listedUntil ? account.listedUntil.getTime() - OVERLAP : now.getTime() - KEEP_DAYS * DAY;
      if (!account.listedUntil) searchedFrom = new Date(from);
      const query = `${JOB_QUERY} after:${Math.floor(from / 1000)}`;
      let pageToken: string | undefined;
      do {
        const page = await gmail.list(query, pageToken);
        await queue(page.ids);
        pageToken = page.nextPageToken;
      } while (pageToken);
      await saveOrStop({ historyId, listedUntil: now, lastSuccessAt: now, searchedFrom });
    }

    // Once: search back a year, for job emails from before the first search went that far.
    const yearAgo = new Date(now.getTime() - KEEP_DAYS * DAY);
    if (!searchedFrom || searchedFrom > yearAgo) {
      const before = Math.floor((searchedFrom ?? now).getTime() / 1000);
      const query = `${JOB_QUERY} after:${Math.floor(yearAgo.getTime() / 1000)} before:${before}`;
      let pageToken: string | undefined;
      do {
        const page = await gmail.list(query, pageToken);
        await queue(page.ids);
        pageToken = page.nextPageToken;
      } while (pageToken);
      await saveOrStop({ searchedFrom: yearAgo });
    }

    const waiting = await db
      .select({ id: gmailMessages.id })
      .from(gmailMessages)
      .where(isNull(gmailMessages.fetchedAt))
      // Newest first, so mail that just arrived doesn't wait behind the backlog.
      .orderBy(desc(gmailMessages.queuedAt))
      .limit(DOWNLOADS_PER_RUN);
    const sorting = await sortingSettings(db);
    // Loaded again only when a job changed, so a company added during the run claims the mail after it.
    let board: { revision: number; companies: Company[] } | undefined;
    const loadBoard = async () => {
      const revision = await jobsRevision(db);
      if (board?.revision !== revision) board = { revision, companies: await loadCompanies(db) };
      return board;
    };
    const readMessage = async (id: string, message: GmailMessage): Promise<void> => {
      const email = readGmail(message);
      const cached = { from: email.from, subject: email.subject, text: email.text.slice(0, TEXT_CHARS) };
      // Read once, and only for mail that stays: filing asks for it before it decides whether the owner must
      // look. A failing or hostile invitation is ignored and never stops the message from being filed.
      let calendar: Promise<ParsedInvitation[]> | undefined;
      const readCalendar = () => calendar ??= (async () => {
        await stillConnected();
        const read = await extractInvitations(message, gmail, { timeoutMs: options.attachmentTimeoutMs });
        await stillConnected();
        return read;
      })();
      for (;;) {
        const { revision, companies } = await loadBoard();
        // Filed first: if the run stops in between, the email is read again and filing it twice is harmless.
        const outcome = await fileEmail(db, { ...email, ...cached }, judge, {
          discover: true, cached: true, connection: account, sorting, companies,
          invited: async () => carriesInvitation(message, await readCalendar()),
        });
        // Other mail is remembered by id only, so it's never downloaded twice and never kept.
        const keep = outcome !== 'no_match' || mentionsJob(cached, sorting.wordRules);
        const invitations = keep ? await readCalendar() : [];
        const store = async (tx: Db) => {
          const updated = await tx
            .update(gmailMessages)
            .set({
              ...(keep ? { ...cached, invited: carriesInvitation(message, invitations) } : {}),
              receivedAt: email.receivedAt,
              fetchedAt: now,
              judgedAt: now,
            })
            // Erased with its job since it was filed: nothing of it is written back.
            .where(and(eq(gmailMessages.id, id), isNull(gmailMessages.erasedAt)))
            .returning({ id: gmailMessages.id });
          if (updated.length && invitations.length) await saveInvitations(tx, id, invitations, email.receivedAt, now);
          return true;
        };
        const stored = outcome === 'no_match'
          // No job can change while this lock is held, so mail is only let go against the board as it is now.
          ? await writeJobs(db, async (tx) => {
              await requireConnection(tx, account);
              return (await jobsRevision(tx)) === revision && store(tx);
            })
          : await connected(store);
        if (!stored) continue;
        result.downloaded++;
        if (outcome === 'linked' || outcome === 'needs_review' || outcome === 'found') result.filed++;
        return;
      }
    };
    /** Kept as read, so one odd or deleted message can't block the queue. */
    const setAside = (id: string) =>
      connected((tx) => tx.update(gmailMessages).set({ fetchedAt: now }).where(eq(gmailMessages.id, id)));
    for (const [i, { id }] of waiting.entries()) {
      if (i) await pause();
      await stillConnected();
      const parsed = gmailMessage.safeParse(await gmail.get(id));
      // Before the judge sees it: disconnecting while it downloaded must keep it here.
      await stillConnected();
      if (!parsed.success) {
        await setAside(id);
        continue;
      }
      try {
        await readMessage(id, parsed.data);
        failures.delete(id);
      } catch (error) {
        if (error instanceof Superseded || error instanceof GmailProblem) throw error;
        // A database that is away fails here too, and ends the run without counting against the message.
        await stillConnected();
        const failed = (failures.get(id) ?? 0) + 1;
        console.error(`Gmail message ${id} could not be read (attempt ${failed} of ${MESSAGE_ATTEMPTS})`, error);
        if (failed < MESSAGE_ATTEMPTS) {
          failures.set(id, failed);
        } else {
          await setAside(id);
          failures.delete(id);
        }
      }
    }
    await saveOrStop({ lastRunAt: now, pausedUntil: null, problem: '', needsReauth: false });
  } catch (error) {
    if (error instanceof Superseded) {
      result.state = 'superseded';
    } else {
      const problem =
        error instanceof GmailProblem ? error : new GmailProblem('Gmail could not be reached. Trying again soon.');
      if (!(error instanceof GmailProblem)) console.error('Gmail sync failed', error);
      // A revoked token fails too: that problem isn't the new connection's to show.
      const saved = await save({
        lastRunAt: now,
        // lastSuccessAt is left alone: only a completed history read or search writes it.
        pausedUntil: problem.pauseMs ? new Date(now.getTime() + problem.pauseMs) : null,
        problem: problem.message,
        needsReauth: problem.reauth,
      });
      result.state = saved ? 'problem' : 'superseded';
    }
  }

  if (!options.skipPrune) await pruneExpired(db, now);
  result.waiting = await waitingCount(db);
  return result;
}

/** Messages waiting to be downloaded. */
export function waitingCount(db: Db): Promise<number> {
  return db.$count(gmailMessages, isNull(gmailMessages.fetchedAt));
}
