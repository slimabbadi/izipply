/**
 * An error whose message is fixed, owner-facing copy written for Settings. Anything else caught
 * around sync is unexpected: log it (never the token) and show generic copy instead.
 */
export class SyncProblem extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SyncProblem';
  }
}

export const syncProblem = (message: string, options?: ErrorOptions) => new SyncProblem(message, options);

/** Fixed copy for an unexpected failure, where its raw text must not reach the page. */
export const UNEXPECTED_SYNC = 'Sync failed. izipply will try again.';
export const UNEXPECTED_SYNC_SETTINGS = 'Sync settings couldn’t be updated.';

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause === undefined ? '' : `\nCaused by: ${describeError(error.cause)}`;
  return `${error.stack ?? error.message}${cause}`;
}

/** Logs a failure with secrets redacted, so reading the console never reveals a token or code. */
export function logSyncFailure(what: string, error: unknown, secrets: readonly (string | undefined)[] = []): void {
  let text = describeError(error);
  for (const secret of secrets) {
    if (secret) text = text.replaceAll(secret, '[redacted]');
  }
  console.error(what, text);
}
