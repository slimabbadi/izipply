import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { urlKey } from '@shared/job';
import { norm } from '@shared/text';
import { dayOf } from '../dates';
import type { Db } from '../db';
import { deviceTokens, emails, jobs, mcpProposals } from '../db/schema';
import { foundApplications, rematchCached } from '../emails';
import { writeJobs } from '../jobs';
import { currentJudge, type Judge } from '../judge';
import { errorLabel } from './errors';
import { acceptIn, pendingProposals, refusedAdditions, type PendingProposal } from './proposals';
import { pairReceipts } from './receipts';

/** One client adds at most this many a day by itself. A runaway one is back to asking after that. */
export const MAX_AUTOMATIC_A_DAY = 50;
const DAY_MS = 86_400_000;

/** Waiting additions whose client the owner lets add by itself, with that client's setting. */
const trusted = (db: Db) => db
  .select({ id: mcpProposals.id, tokenId: deviceTokens.id, autoAdd: deviceTokens.autoAdd })
  .from(mcpProposals)
  .innerJoin(deviceTokens, eq(deviceTokens.id, mcpProposals.tokenId))
  .where(and(
    eq(mcpProposals.status, 'pending'), eq(mcpProposals.kind, 'add'),
    eq(deviceTokens.scope, 'mcp'), ne(deviceTokens.autoAdd, 'ask'),
  ))
  .orderBy(mcpProposals.createdAt, mcpProposals.id);

const linkOf = (proposal: PendingProposal) => proposal.changes.find((change) => change.label === 'Link')?.after ?? '';

/**
 * Accepts what the owner's settings allow, and returns the ids. Only an application that was sent, and only as a new
 * job. Anything the owner turned down, undid or deleted before waits for them, and so does one that would complete a
 * job already on the board.
 */
async function acceptTrusted(db: Db, now: Date): Promise<Map<string, string>> {
  const added = new Map<string, string>();
  // Nearly always empty, and then nothing is locked.
  if (!(await trusted(db)).length) return added;
  await writeJobs(db, async (tx) => {
    const rows = await trusted(tx);
    const waiting = await pendingProposals(tx);
    const byId = new Map(waiting.map((proposal) => [proposal.id, proposal]));
    const pairs = pairReceipts(waiting, await foundApplications(tx));
    const refused = [
      ...await refusedAdditions(tx),
      ...await tx.select({ company: jobs.company, title: jobs.title, urlKey: jobs.urlKey }).from(jobs).where(isNotNull(jobs.deletedAt)),
    ];
    const used = new Map<string, number>();
    for (const { id, tokenId, autoAdd } of rows) {
      const proposal = byId.get(id);
      const receipts = pairs.get(id)?.ids;
      if (!proposal || proposal.problem || proposal.status !== 'applied' || !proposal.appliedAt) continue;
      if (dayOf(proposal.appliedAt) > dayOf(now) || (autoAdd === 'receipt' && !receipts)) continue;
      const link = linkOf(proposal);
      const key = link && urlKey(link);
      if (refused.some((gone) => (!!key && gone.urlKey === key) ||
        (!!gone.title && norm(gone.company) === norm(proposal.company) && norm(gone.title) === norm(proposal.title)))) continue;
      const count = used.get(tokenId) ?? await tx.$count(mcpProposals, and(
        eq(mcpProposals.tokenId, tokenId), isNotNull(mcpProposals.autoAdded), gt(mcpProposals.resolvedAt, new Date(now.getTime() - DAY_MS)),
      ));
      used.set(tokenId, count);
      if (count >= MAX_AUTOMATIC_A_DAY) continue;
      const outcome = await acceptIn(tx, id, receipts, true);
      if (!outcome.ok) continue;
      used.set(tokenId, count + 1);
      added.set(id, outcome.jobId);
    }
  });
  return added;
}

/**
 * Adds the sent applications the owner chose not to be asked about, after a suggestion or new mail came in. Returns
 * the job of each suggestion it accepted.
 */
export async function addAutomatically(db: Db, judge?: Judge, now = new Date()): Promise<Map<string, string>> {
  const added = await acceptTrusted(db, now);
  if (added.size) {
    // The jobs are saved, so a failed mail match is not a failed addition. The next one catches up.
    await (async () => rematchCached(db, now, judge ?? await currentJudge(db)))()
      .catch((error) => console.error('Could not match cached mail after adding suggestions:', errorLabel(error)));
  }
  return added;
}

export interface AutomaticAddition {
  id: string;
  jobId: string;
  company: string;
  title: string;
  tokenName: string;
  addedAt: Date;
  /** The employer's receipt is filed under it. */
  receipt: boolean;
}

/** What was added without a click since the owner last said they had seen it, newest first. */
export async function automaticAdditions(db: Db): Promise<AutomaticAddition[]> {
  const rows = await db
    .select({
      id: mcpProposals.id, jobId: jobs.id, company: jobs.company, title: jobs.title,
      tokenName: mcpProposals.tokenName, addedAt: mcpProposals.resolvedAt,
      receipt: sql<boolean>`exists (
        select 1 from ${emails} where ${emails.jobId} = ${jobs.id} and ${emails.state} = 'accepted' and ${emails.kind} = 'received'
      )`,
    })
    .from(mcpProposals)
    .innerJoin(jobs, eq(jobs.id, mcpProposals.jobId))
    .where(and(eq(mcpProposals.autoAdded, 'new'), eq(mcpProposals.status, 'accepted'), isNull(jobs.deletedAt)))
    .orderBy(desc(mcpProposals.resolvedAt), mcpProposals.id);
  return rows.map(({ addedAt, ...row }) => ({ ...row, addedAt: addedAt! }));
}

/** The owner has seen these, so Home stops listing them. The jobs stay. */
export async function markAdditionsSeen(db: Db, ids: string[]): Promise<void> {
  if (ids.length) await db.update(mcpProposals).set({ autoAdded: 'seen' }).where(and(inArray(mcpProposals.id, ids), eq(mcpProposals.autoAdded, 'new')));
}
