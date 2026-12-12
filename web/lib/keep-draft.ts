import { unstable_rethrow } from 'next/navigation';

export const SAVE_FAILED = 'That didn’t save. Check your connection and try again.';

/**
 * A rejected save that reaches the error boundary unmounts the form and the draft with it. This
 * answers `failed` instead, so the form stays and can be sent again. Next's own signals, such as
 * the redirect to sign-in when the session ran out, still go through.
 */
export async function keepDraft<T>(save: Promise<T>, failed: T): Promise<T> {
  try {
    return await save;
  } catch (error) {
    unstable_rethrow(error);
    console.error(error);
    return failed;
  }
}
