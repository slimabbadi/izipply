import { z } from 'zod';
import type { DeskConfig } from './desk-config';
import { deskAnswers, deskBatchDone, deskDone, type DeskBatchResult, type deskDecision } from './desk-contract';

/**
 * - `away`: the computer or the desk on it can't be reached. A decision was not sent.
 * - `unknown`: a decision may or may not have been saved.
 * - `refused`: the desk said no, and why.
 * - `gone`: there is no such application or document.
 * - `broken`: it answered with something izipply can't use.
 */
export type DeskTrouble = 'away' | 'unknown' | 'refused' | 'gone' | 'broken';

/** `shown` is written for the owner. No desk address, token or application text goes into the error itself. */
export class DeskProblem extends Error {
  constructor(readonly kind: DeskTrouble, readonly shown: string) {
    super(`desk: ${kind}`);
  }
}

const JSON_TIMEOUT = 10_000;
/** A decision wakes Scout, which alone can take the desk 10 seconds. A PDF can be large. */
const LONG_TIMEOUT = 25_000;
const MB = 1024 * 1024;
/** The desk refuses 100,000 bytes and more. */
const POST_LIMIT = 100_000;

/** Failures from before a connection existed, so nothing can have arrived. */
const NEVER_CONNECTED = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT',
]);

const AWAY = 'Your computer isn’t reachable. It may be off, asleep or not running the review desk.';
const UNKNOWN = 'Your computer didn’t confirm this, so it may or may not have been saved. Check the application before you try again.';
const UNREADABLE = 'Your computer sent an answer izipply can’t read.';

const oneLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 300);

const codeOf = (error: unknown): unknown => {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && 'code' in cause ? cause.code : undefined;
};

async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new DeskProblem('broken', 'Your computer sent more data than izipply accepts at once.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export type DeskDocument = { kind: 'clean' | 'changes' } | { kind: 'attachment'; index: number };

/** Talks to the owner's desk. It stores nothing, follows no redirect and never repeats a decision by itself. */
export function deskClient(config: DeskConfig, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  const call = (path: string, wait: number, init: RequestInit = {}) => {
    const timeout = AbortSignal.timeout(wait);
    return fetcher(`${config.origin}${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${config.token}` },
      cache: 'no-store',
      // A redirect could carry the token or a decision somewhere else, so it counts as a wrong answer.
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  };

  async function get(path: string, wait: number, limit: number): Promise<Buffer | null> {
    try {
      const response = await call(path, wait);
      if (response.status === 200) return await readLimited(response, limit);
      await response.body?.cancel();
      switch (response.status) {
        case 204: return null;
        case 401: case 403: throw new DeskProblem('refused', 'Your computer refused izipply’s key. Set the same desk token on both sides.');
        case 404: throw new DeskProblem('gone', 'Your computer doesn’t have that any more.');
        // Tailscale answers these itself while the computer is on and the desk is not running.
        case 502: case 503: case 504: throw new DeskProblem('away', AWAY);
        default: throw new DeskProblem('broken', UNREADABLE);
      }
    } catch (error) {
      if (error instanceof DeskProblem) throw error;
      signal?.throwIfAborted();
      throw new DeskProblem('away', AWAY);
    }
  }

  async function json<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const raw = await get(path, JSON_TIMEOUT, 8 * MB);
    try {
      return schema.parse(JSON.parse(raw!.toString('utf8')));
    } catch {
      // The parse error would quote the application, so it stops here.
      throw new DeskProblem('broken', UNREADABLE);
    }
  }

  const pathOf = (document: DeskDocument, job: number) =>
    `/${document.kind === 'attachment' ? `attachment${document.index}` : document.kind}/${job}`;

  async function file(path: string, limit: number, magic: string): Promise<Buffer | null> {
    const bytes = await get(path, LONG_TIMEOUT, limit);
    if (bytes && !bytes.subarray(0, magic.length).equals(Buffer.from(magic, 'latin1'))) throw new DeskProblem('broken', UNREADABLE);
    return bytes;
  }

  return {
    queue: () => json('/queue', deskAnswers.queue),
    memory: () => json('/queue', deskAnswers.memory),
    decisions: () => json('/decisions', deskAnswers.decisions),
    review: () => json('/review', deskAnswers.review),
    job: (job: number) => json(`/job/${job}`, deskAnswers.job),

    async pdf(document: DeskDocument, job: number): Promise<Buffer> {
      const bytes = await file(pathOf(document, job), 20 * MB, '%PDF-');
      if (!bytes) throw new DeskProblem('gone', 'Your computer doesn’t have that any more.');
      return bytes;
    },

    /** One page as an image, or null after the last page. */
    page: (document: DeskDocument, job: number, page: number, dark: boolean) =>
      file(`${pathOf(document, job)}/${page}${dark ? '/dark' : ''}`, 15 * MB, '\x89PNG'),

    /** Sends one decision, once. `unknown` is the honest answer whenever the desk did not say what happened. */
    async decide(decision: z.output<typeof deskDecision>): Promise<z.output<typeof deskDone> & { batch?: DeskBatchResult }> {
      const body = JSON.stringify(
        decision.event === 'settings' ? { ...decision, answers: Object.fromEntries(decision.answers) }
          : decision.event === 'revise' ? { ...decision, feedback: decision.reason } : decision,
      );
      if (Buffer.byteLength(body) >= POST_LIMIT) throw new DeskProblem('refused', 'That is too long to send. Nothing was saved.');
      let response: Response;
      let text: string;
      try {
        response = await call('/decision', LONG_TIMEOUT, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        text = (await readLimited(response, MB)).toString('utf8');
      } catch (error) {
        if (NEVER_CONNECTED.has(String(codeOf(error)))) throw new DeskProblem('away', `${AWAY} Nothing was sent.`);
        throw new DeskProblem('unknown', UNKNOWN);
      }
      if (response.status === 401 || response.status === 403) {
        throw new DeskProblem('refused', 'Your computer refused izipply’s key, so nothing was saved. Set the same desk token on both sides.');
      }
      let answer: unknown;
      try {
        answer = JSON.parse(text);
      } catch {
        throw new DeskProblem('unknown', UNKNOWN);
      }
      if (response.status === 409) {
        const why = z.object({ error: z.string() }).safeParse(answer);
        throw new DeskProblem('refused', (why.success && oneLine(why.data.error)) || 'Your computer refused that.');
      }
      if (response.status === 200 && decision.event === 'approve-batch') {
        const done = deskBatchDone.safeParse(answer);
        // Every application has to be accounted for, once. Otherwise nobody can say what was approved.
        const settled = done.success ? [...done.data.approved, ...done.data.refused.map((one) => one.id)].sort((a, b) => a - b) : [];
        if (!done.success || settled.join() !== decision.jobs.map((job) => job.id).sort((a, b) => a - b).join()) throw new DeskProblem('unknown', UNKNOWN);
        const { approved, refused, message, reload } = done.data;
        return { message, reload, batch: { approved, refused: refused.map((one) => ({ id: one.id, error: oneLine(one.error) })) } };
      }
      const done = deskDone.safeParse(answer);
      if (response.status !== 200 || !done.success) throw new DeskProblem('unknown', UNKNOWN);
      return done.data;
    },
  };
}
