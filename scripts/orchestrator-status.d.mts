export const ISSUE_VIEW_FIELDS: string;
export const PR_VIEW_FIELDS: string;
export const WORKER_STATUSES: string[];
export const USAGE: string;

export type WorkerStatus = 'pending' | 'running' | 'complete' | 'blocked' | 'failed' | 'unknown';
export type IssueState = 'open' | 'closed' | 'unknown';
export type PrState = 'open' | 'closed' | 'merged' | 'unknown';
export type ReviewStatus = 'approved' | 'changes-requested' | 'pending' | 'commented' | 'unknown';
export type CiStatus = 'passed' | 'failed' | 'pending' | 'unknown';
export type MergeStatus = 'merged' | 'open' | 'draft' | 'conflicts' | 'behind' | 'closed' | 'unknown';
export type DependencyStatus = 'satisfied' | 'pending' | 'not-planned' | 'unknown';

export interface CheckpointItemInput {
  issue: number;
  pr?: number | null;
  worker?: string | null;
  workerStatus?: WorkerStatus;
  branch?: string | null;
  commit?: string | null;
  files?: string[] | null;
  dependsOn?: number[] | null;
  nextAction?: string | null;
  lastVerified?: string | null;
}

export interface CheckpointInput {
  version: 1;
  batch?: string | null;
  generatedAt?: string | null;
  items: CheckpointItemInput[];
}

export interface CheckpointItem {
  issue: number;
  pr: number | null;
  worker: string | null;
  workerStatus: WorkerStatus;
  branch: string | null;
  commit: string | null;
  files: string[];
  dependsOn: number[];
  nextAction: string | null;
  lastVerified: string | null;
}

export interface Checkpoint {
  version: 1;
  batch: string | null;
  generatedAt: string | null;
  items: CheckpointItem[];
}

export interface StatusError {
  source: 'issue' | 'pr';
  message: string;
}

export interface StatusIssue {
  number: number;
  state: IssueState;
  stateReason: 'completed' | 'not-planned' | null;
  title: string | null;
  url: string | null;
}

export interface StatusPr {
  number: number;
  state: PrState;
  isDraft: boolean | null;
  title: string | null;
  url: string | null;
  mergedAt: string | null;
}

export interface StatusWorker {
  name: string | null;
  status: WorkerStatus;
  branch: string | null;
  commit: string | null;
}

export interface StatusReview {
  status: ReviewStatus;
  decision: string | null;
}

export interface StatusCi {
  status: CiStatus;
  failing: string[];
  pending: string[];
}

export interface StatusMerge {
  status: MergeStatus;
  mergeable: string | null;
  mergeStateStatus: string | null;
}

export interface StatusDependency {
  issue: number;
  status: DependencyStatus;
}

export interface StatusItem {
  issue: StatusIssue;
  pr: StatusPr | null;
  worker: StatusWorker;
  review: StatusReview;
  ci: StatusCi;
  merge: StatusMerge;
  files: string[];
  dependencies: StatusDependency[];
  blockedBy: number[];
  overlapsWith: number[];
  nextAction: string | null;
  lastVerified: string | null;
  errors: StatusError[];
}

export interface StatusOverlap {
  issues: number[];
  files: string[];
}

export interface StatusBlocked {
  issue: number;
  waitingOn: StatusDependency[];
}

export interface StatusOutstandingApproval {
  issue: number;
  pr: number;
  review: ReviewStatus;
}

export interface StatusStalledBranch {
  issue: number;
  pr: number;
  status: 'conflicts' | 'behind';
}

export interface StatusRepeatedCiFailure {
  check: string;
  issues: number[];
}

export interface StatusTopError {
  issue: number;
  source: 'issue' | 'pr';
  message: string;
}

export interface OrchestratorReport {
  version: 1;
  batch: string | null;
  generatedAt: string | null;
  items: StatusItem[];
  overlaps: StatusOverlap[];
  blocked: StatusBlocked[];
  outstandingApprovals: StatusOutstandingApproval[];
  stalledBranches: StatusStalledBranch[];
  repeatedCiFailures: StatusRepeatedCiFailure[];
  errors: StatusTopError[];
  ok: boolean;
  exitCode: 0 | 1;
}

export interface OrchestratorStatusOptions {
  runner?: (args: string[]) => Promise<string>;
}

export interface CliOptions {
  runner?: (args: string[]) => Promise<string>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  readCheckpoint?: (source: string) => unknown;
}

export interface ParsedCliArgs {
  help?: boolean;
  json?: boolean;
  checkpoint?: string;
  error?: string;
}

export function validateCheckpoint(value: unknown): Checkpoint;
export function readCheckpointFile(source: string): unknown;
export function deriveChecks(rollup: unknown): StatusCi;
export function deriveReview(decisionValue: unknown, reviewsValue: unknown): StatusReview;
export function deriveMerge(pr: {
  state?: string;
  isDraft?: boolean | null;
  mergeable?: string | null;
  mergeStateStatus?: string | null;
} | null): StatusMerge;
export function buildOrchestratorStatus(
  checkpointInput: CheckpointInput | Checkpoint,
  options?: OrchestratorStatusOptions,
): Promise<OrchestratorReport>;
export function formatText(report: OrchestratorReport): string;
export function parseCliArgs(argv: string[]): ParsedCliArgs;
export function runCli(argv: string[], options?: CliOptions): Promise<number>;
