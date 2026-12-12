import { browser } from 'wxt/browser';
import { logFailure } from './tasks';

/**
 * The error `tabs.sendMessage` rejects with when the tab has no content script listening: a browser page, or a tab
 * opened before Jobfill was installed. Chrome and Firefox both say "Receiving end does not exist". Any other
 * rejection came from a listener that ran and failed.
 */
export function isMissingReceiver(error: unknown): boolean {
  return error instanceof Error && /Receiving end does not exist/i.test(error.message);
}

/** A `.catch` handler that drops only the missing-receiver error and rethrows everything else. */
export function ignoreMissingReceiver(error: unknown): void {
  if (!isMissingReceiver(error)) throw error;
}

// Runtime messages go through the functions below, never through `browser.runtime` or `browser.tabs` directly
// so replies use the callback supported by older Chrome. Chrome before 148 drops a promise returned from an onMessage listener, so the
// reply goes through `sendResponse`, which can't reject: a handler's failure travels as a value and is thrown again
// on the sending side.

type Listener = Parameters<typeof browser.runtime.onMessage.addListener>[0];
type Sender = Parameters<Listener>[1];

interface Failure {
  jobfillError: string;
}

const isFailure = (reply: unknown): reply is Failure =>
  typeof reply === 'object' && reply !== null && 'jobfillError' in reply;

/** Answers runtime messages. `handle` returns undefined for a message that another listener or frame should answer. */
export function onRequest(handle: (message: unknown, sender: Sender) => Promise<unknown> | undefined): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const reply = handle(message, sender);
    if (!reply) return undefined;
    reply.then(sendResponse, (error: unknown) => {
      console.error('Jobfill: could not answer a message:', error);
      sendResponse({ jobfillError: error instanceof Error ? error.message : String(error) } satisfies Failure);
    }).catch(logFailure('sending a message reply'));
    // Literal `true` keeps the channel open until sendResponse is called.
    return true;
  });
}

function received<T>(reply: unknown): T {
  if (isFailure(reply)) throw new Error(reply.jobfillError);
  return reply as T;
}

/** Asks the background. Rejects when its handler failed. */
export async function sendToExtension<T = unknown>(message: unknown): Promise<T> {
  return received<T>(await browser.runtime.sendMessage(message));
}

/** Asks a tab's content scripts, all frames or one. Rejects when the handler failed or nothing is listening. */
export async function sendToTab<T = unknown>(tabId: number, message: unknown, frameId?: number): Promise<T> {
  return received<T>(await (frameId === undefined
    ? browser.tabs.sendMessage(tabId, message)
    : browser.tabs.sendMessage(tabId, message, { frameId })));
}
