'use server';

import { requireOwner } from './auth';
import { deskClient, DeskProblem, type DeskTrouble } from './prolife/desk';
import { deskConfig } from './prolife/desk-config';
import { deskDecision, type DeskBatchResult, type DeskDecision } from './prolife/desk-contract';

export type DeskResult = { ok: true; message: string; reload: boolean; batch?: DeskBatchResult } | { ok: false; kind: DeskTrouble; message: string };

/**
 * Sends one decision of the signed-in owner to the review desk. This is the only caller of the desk's decision
 * route: nothing in the worker, MCP or sync may import it (tests/desk.test.ts).
 */
export async function decideDeskAction(raw: DeskDecision): Promise<DeskResult> {
  await requireOwner();
  const config = deskConfig();
  if (!config) return { ok: false, kind: 'refused', message: 'The review desk isn’t connected on this server.' };
  const parsed = deskDecision.safeParse(raw);
  if (!parsed.success) return { ok: false, kind: 'refused', message: 'That wasn’t understood, so nothing was sent.' };
  try {
    return { ok: true, ...(await deskClient(config).decide(parsed.data)) };
  } catch (error) {
    if (error instanceof DeskProblem) return { ok: false, kind: error.kind, message: error.shown };
    throw error;
  }
}
