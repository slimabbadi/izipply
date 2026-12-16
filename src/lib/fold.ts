import { readStorage, writeStorage } from './safe-storage';

const FOLD_KEY = 'jobfill:withdrawn-folded';
const VARIANT_STATS_KEY = 'jobfill:variant-stats-folded';

/** Whether the Withdrawn fold was left open, or closed when storage is unavailable. */
export function readWithdrawnOpen(): boolean {
  return readStorage('local', FOLD_KEY) === 'open';
}

export function writeWithdrawnOpen(open: boolean): void {
  writeStorage('local', FOLD_KEY, open ? 'open' : 'folded');
}

/** The résumé outcome fold starts closed and remembers whether it was left open. */
export function readVariantStatsOpen(): boolean {
  return readStorage('local', VARIANT_STATS_KEY) === 'open';
}

export function writeVariantStatsOpen(open: boolean): void {
  writeStorage('local', VARIANT_STATS_KEY, open ? 'open' : 'folded');
}
