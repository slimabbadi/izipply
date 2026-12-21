export const REQUEST_TIMEOUT_MS: number;
export const RETRY_DELAY_MS: number;
export interface SiteCheck {
  url: string;
  status: number;
  location?: string;
  redirect?: 'manual' | 'follow' | 'error';
  pressedStatus?: string;
  demoCta?: boolean;
}
export const SITE_CHECKS: SiteCheck[];
export const DEMO_CHECKS: SiteCheck[];
export const CHECKS: SiteCheck[];
/** Whether a homepage's hero action row links to the demo. */
export function hasDemoCta(html: string): boolean;
export interface WatchFailure {
  url: string;
  expected: string;
  reason: string;
}
export interface WatchResult {
  url: string;
  expected: string;
  ok: boolean;
  detail?: string;
  reason?: string;
  attempts: number;
}
export interface SiteWatchOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  timeoutMs?: number;
  retryDelayMs?: number;
  retries?: number;
  checks?: SiteCheck[];
}
export interface SiteWatchResult {
  ok: boolean;
  exitCode: number;
  results: WatchResult[];
  failures: WatchFailure[];
  markdown: string;
}
export function formatFailureMarkdown(failures: WatchFailure[]): string;
export function runSiteWatch(options?: SiteWatchOptions): Promise<SiteWatchResult>;
