export interface RecoveryRun {
  id: number | string;
  repository?: { full_name?: string };
  head_repository?: { full_name?: string };
  event?: string;
  path?: string;
  head_branch?: string;
  head_sha?: string;
  pull_requests?: unknown[];
  status?: string;
  conclusion?: string | null;
  run_attempt?: number;
}

export interface RecoveryJobStep {
  name?: string;
  status?: string;
  conclusion?: string | null;
}

export interface RecoveryJob {
  name?: string;
  status?: string;
  conclusion?: string | null;
  run_attempt?: number;
  steps?: RecoveryJobStep[];
}

export interface RecoveryJobsResponse {
  total_count?: number;
  jobs?: RecoveryJob[];
}

export interface RecoveryArtifact {
  name?: string;
  expired?: boolean;
}

export interface RecoveryArtifactsResponse {
  total_count?: number;
  artifacts?: RecoveryArtifact[];
}

export interface RecoveryInspectionInput {
  repo: string;
  runId: string;
  tag: string;
  target: string;
  headSha: string;
  run: RecoveryRun;
  jobs: RecoveryJobsResponse;
  artifacts: RecoveryArtifactsResponse;
}

export type RecoveryInspection =
  | { action: 'skip'; reason: string }
  | { action: 'recover'; artifact: string; attempt: number };

export function inspectReleaseRun(input: RecoveryInspectionInput): RecoveryInspection;

export interface RecoveryDispatchPlanInput {
  repo: string;
  runId: string;
  tag: string;
  headSha: string;
  tagSha: string;
  run: RecoveryRun;
  workflowAtTag: boolean;
  artifacts: RecoveryArtifactsResponse;
}

export interface RecoveryDispatchPlan {
  targets: string[];
  message?: string;
}

export function planRecoveryDispatch(input: RecoveryDispatchPlanInput): RecoveryDispatchPlan;
