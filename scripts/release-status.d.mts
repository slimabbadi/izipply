export const REPO: string;
export const GHCR_OWNER: string;
export const IMAGE_NAMES: { web: string; worker: string };
export const DEPLOY_ENVIRONMENTS: { website: string; demo: string };
export const PI_SCRIPT: string;
export const STATE_LABELS: { ok: string; mismatch: string; unknown: string };
export const WEBSITE_CHECKS: import('./site-watch.mjs').SiteCheck[];
export const DEMO_CHECKS: import('./site-watch.mjs').SiteCheck[];

export type ReleaseState = 'ok' | 'mismatch' | 'unknown';

export interface ReleaseBranch {
  name: string | null;
  sha: string | null;
  state: ReleaseState;
  reason: string | null;
}
export interface LatestRelease {
  tag: string | null;
  sha: string | null;
  publishedAt: string | null;
  state: ReleaseState;
  reason: string | null;
}
export interface ReleaseInfo {
  defaultBranch: ReleaseBranch;
  latestRelease: LatestRelease;
  comparison: { state: ReleaseState; detail: string };
}
export interface GhcrCheck {
  target: 'web' | 'worker';
  image: string;
  state: ReleaseState;
  detail: string;
}
export interface DeployedRevision {
  environment: string;
  ref: string | null;
  sha: string | null;
  reason: string | null;
  state: ReleaseState;
  detail: string;
}
export interface PiHealth {
  state: ReleaseState;
  detail: string;
}
export interface PiVersions {
  state: ReleaseState;
  web: string | null;
  worker: string | null;
  detail: string;
}
export interface PiStatus {
  state: ReleaseState;
  health: PiHealth;
  versions: PiVersions;
}
export interface ExtensionStatus {
  state: ReleaseState;
  path: string;
  version: string | null;
  detail: string;
}
export interface ReleaseStatusOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  runCommand?: (file: string, args: string[]) => Promise<{ code: number; stdout?: string; stderr?: string }>;
  piHost?: string | null;
  checkDemo?: boolean;
  extensionDist?: string;
  timeoutMs?: number;
}
export interface ReleaseStatusResult {
  ok: boolean;
  exitCode: number;
  lines: string[];
  summary: { ok: number; mismatch: number; unknown: number };
  release: ReleaseInfo;
  ghcr: { web: GhcrCheck; worker: GhcrCheck };
  website: { state: ReleaseState; results: import('./site-watch.mjs').WatchResult[] };
  demo: { state: ReleaseState; results: import('./site-watch.mjs').WatchResult[]; checked: boolean };
  deployed: { website: DeployedRevision; demo: DeployedRevision };
  pi: PiStatus;
  extension: ExtensionStatus;
}
export interface ParsedPiSmoke {
  webVersion: string | null;
  workerVersion: string | null;
  health: string | null;
  notifications: string | null;
  sync: string | null;
  failures: string[];
  lineCount: number;
}
export interface ReleaseStatusArgs {
  checkDemo: boolean;
  piHost: string | null;
  extensionDist: string | undefined;
}
export function parsePiSmoke(output: unknown): ParsedPiSmoke;
export function runReleaseStatus(options?: ReleaseStatusOptions): Promise<ReleaseStatusResult>;
export function parseArgs(argv: string[]): ReleaseStatusArgs | { error: string };
