import { readStorage, writeStorage } from './safe-storage';

const FOLD_KEY = 'jobfill:withdrawn-folded';

/** Whether the Withdrawn fold was left open, or closed when storage is unavailable. */
export function readWithdrawnOpen(): boolean {
  return readStorage('local', FOLD_KEY) === 'open';
}

export function writeWithdrawnOpen(open: boolean): void {
  writeStorage('local', FOLD_KEY, open ? 'open' : 'folded');
}
