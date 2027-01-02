'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireOwner } from './auth';
import { db } from './db';
import { rematchCached } from './emails';
import { currentJudge } from './judge';
import { prolifeConfig } from './prolife/config';
import { decide, type Outcome } from './prolife/decide';
import { prolifeReader, ProlifeProblem } from './prolife/github';

const jobId = z.string().min(1).max(200);
const input = z.object({
  batch: z.int().positive(),
  issue: z.int().positive(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  decision: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('add'), seen: z.array(jobId).max(500) }),
    z.object({ kind: z.literal('link'), jobId }),
    z.object({ kind: z.literal('apply') }),
    z.object({ kind: z.literal('dismiss') }),
    z.object({ kind: z.literal('reset') }),
  ]),
});
export type ProlifeDecisionInput = z.input<typeof input>;
export type ProlifeDecisionResult = { ok: true } | { ok: false; message: string };

/** Stores the owner's decision about one ProLife application, after reading that application again. */
export async function decideProlifeAction(raw: ProlifeDecisionInput): Promise<ProlifeDecisionResult> {
  await requireOwner();
  const config = prolifeConfig();
  if (!config) return { ok: false, message: 'ProLife isn’t connected on this server.' };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, message: 'That choice wasn’t understood. Refresh and try again.' };
  const { batch, issue, digest, decision } = parsed.data;
  let outcome: Outcome;
  try {
    const { source, evidence, problem } = await prolifeReader(config).record(batch, issue);
    if (!evidence) return { ok: false, message: problem ?? 'This application can’t be read right now.' };
    outcome = await decide(db, { source, evidence }, digest, decision);
  } catch (error) {
    if (error instanceof ProlifeProblem) return { ok: false, message: error.shown };
    console.error('ProLife decision failed:', error instanceof Error ? error.name : 'unknown error');
    return { ok: false, message: 'Nothing was changed. Try again.' };
  }
  if (outcome.state === 'done' && decision.kind === 'add') await rematchCached(db, undefined, await currentJudge(db));
  revalidatePath('/', 'layout');
  return outcome.state === 'done'
    ? { ok: true }
    : { ok: false, message: 'This application or a matching job changed since you opened the page. Nothing was changed. Check it again.' };
}
