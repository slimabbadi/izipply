import type { DeskTrouble } from './desk';
import type { DeskJob, DeskLogEntry, DeskMemory, DeskQueueJob, DeskReviewRow } from './desk-contract';

/** What stands in the way of showing something, in words for the owner. */
export interface Trouble { kind: DeskTrouble | 'offline'; text: string }

export class DeskReadError extends Error {
  constructor(readonly trouble: Trouble) {
    super(`desk read: ${trouble.kind}`);
  }
}

export const DESK_API = '/api/prolife/desk';
const OFFLINE: Trouble = { kind: 'offline', text: 'izipply isn’t answering. Check your connection.' };
const KINDS: string[] = ['away', 'unknown', 'refused', 'gone', 'broken'] satisfies DeskTrouble[];

/** Asks izipply's own server, which asks the owner's computer. Throws a `DeskReadError`, or the abort. */
async function ask(path: string, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${DESK_API}/${path}`, { cache: 'no-store', signal });
  } catch {
    signal?.throwIfAborted();
    throw new DeskReadError(OFFLINE);
  }
  if (response.ok) return response;
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- an error page that isn't JSON is reported just below
  const said: unknown = await response.json().catch(() => null);
  if (said && typeof said === 'object' && 'error' in said && typeof said.error === 'string'
    && 'kind' in said && typeof said.kind === 'string' && KINDS.includes(said.kind)) {
    throw new DeskReadError({ kind: said.kind as DeskTrouble, text: said.error });
  }
  throw new DeskReadError(OFFLINE);
}

async function json<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await ask(path, signal);
  try {
    return await response.json() as T;
  } catch {
    signal?.throwIfAborted();
    throw new DeskReadError(OFFLINE);
  }
}

export const readQueue = (signal?: AbortSignal) => json<DeskQueueJob[]>('queue', signal);
export const readJob = (id: number, signal?: AbortSignal) => json<DeskJob>(`job/${id}`, signal);
export const readMemory = (signal?: AbortSignal) => json<DeskMemory>('memory', signal);
export const readReview = (signal?: AbortSignal) => json<DeskReviewRow[]>('review', signal);
export const readLog = (signal?: AbortSignal) => json<DeskLogEntry[]>('decisions', signal);

/** One page of a document as an image, or null after its last page. */
export async function readPage(path: string, page: number, dark: boolean, signal: AbortSignal): Promise<Blob | null> {
  const response = await ask(`${path}/${page}${dark ? '/dark' : ''}`, signal);
  if (response.status === 204) return null;
  try {
    return await response.blob();
  } catch {
    signal.throwIfAborted();
    throw new DeskReadError(OFFLINE);
  }
}

export const troubleOf = (error: unknown): Trouble => error instanceof DeskReadError ? error.trouble : OFFLINE;
