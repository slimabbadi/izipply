export const REQUIRED_CHECKS: string[];
export const POLL_INTERVAL_MS: number;
export const TIMEOUT_MS: number;
export interface MergeTrainOptions {
  runner?: (args: string[]) => Promise<string>;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  dryRun?: boolean;
}
export function runMergeTrain(prNumbers: number[], options?: MergeTrainOptions): Promise<number>;
