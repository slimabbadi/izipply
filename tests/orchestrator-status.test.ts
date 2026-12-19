// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ISSUE_VIEW_FIELDS,
  PR_VIEW_FIELDS,
  buildOrchestratorStatus,
  deriveChecks,
  deriveMerge,
  deriveReview,
  formatText,
  parseCliArgs,
  readCheckpointFile,
  runCli,
  validateCheckpoint,
  type CheckpointInput,
  type OrchestratorReport,
} from '../scripts/orchestrator-status.mjs';

type RawIssue = {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED';
  stateReason?: 'COMPLETED' | 'NOT_PLANNED' | '';
  url: string;
};

type RawReview = {
  state: string;
  submittedAt?: string;
  author?: { login: string };
};

type RawCheck = {
  __typename?: string;
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string | null;
  state?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt?: string;
};

type RawPr = {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft?: boolean;
  mergeable?: string;
  mergeStateStatus?: string;
  mergedAt?: string | null;
  reviewDecision?: string;
  reviews?: RawReview[];
  statusCheckRollup?: RawCheck[];
  url: string;
};

type FakeGhOptions = {
  issues?: Record<number, RawIssue>;
  prs?: Record<number, RawPr>;
  failIssue?: Record<number, unknown>;
  failPr?: Record<number, unknown>;
};

function rawIssue(number: number, overrides: Partial<RawIssue> = {}): RawIssue {
  return {
    number,
    title: `Issue ${number}`,
    state: 'OPEN',
    stateReason: '',
    url: `https://github.com/owner/repo/issues/${number}`,
    ...overrides,
  };
}

function rawCheck(overrides: Partial<RawCheck> = {}): RawCheck {
  return {
    __typename: 'CheckRun',
    name: 'CI result',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    completedAt: '2026-12-18T10:00:00Z',
    ...overrides,
  };
}

function rawPr(number: number, overrides: Partial<RawPr> = {}): RawPr {
  return {
    number,
    title: `PR ${number}`,
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    mergedAt: null,
    reviewDecision: '',
    reviews: [],
    statusCheckRollup: [rawCheck()],
    url: `https://github.com/owner/repo/pull/${number}`,
    ...overrides,
  };
}

function fakeGh(options: FakeGhOptions = {}) {
  const calls: string[][] = [];
  const { issues = {}, prs = {}, failIssue = {}, failPr = {} } = options;
  const runner = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [command, subcommand, target, jsonFlag, fields] = args;
    if ((command !== 'issue' && command !== 'pr') || subcommand !== 'view' || jsonFlag !== '--json') {
      throw new Error(`Unexpected gh command: ${args.join(' ')}`);
    }
    if (!fields) throw new Error(`Missing --json fields in gh command: ${args.join(' ')}`);
    const number = Number(target);
    if (command === 'issue') {
      if (number in failIssue) throw failIssue[number];
      const issue = issues[number];
      if (!issue) throw new Error(`No fake issue #${number}`);
      return JSON.stringify(issue);
    }
    if (number in failPr) throw failPr[number];
    const pr = prs[number];
    if (!pr) throw new Error(`No fake PR #${number}`);
    return JSON.stringify(pr);
  };
  return { runner, calls };
}

function failure(stderr: string): Error {
  return Object.assign(new Error('gh command failed'), { stderr });
}

function item(report: OrchestratorReport, issue: number) {
  const found = report.items.find((entry) => entry.issue.number === issue);
  if (!found) throw new Error(`Missing report item #${issue}`);
  return found;
}

describe('checkpoint validation', () => {
  it('fills unknown defaults for a minimal checkpoint and normalizes paths and dependencies', () => {
    const normalized = validateCheckpoint({
      version: 1,
      batch: '  retro-2026-12  ',
      generatedAt: ' 2026-12-18T18:00:00Z ',
      items: [
        {
          issue: 166,
          pr: 181,
          worker: ' onboarding ',
          workerStatus: 'complete',
          branch: 'feat/166',
          commit: 'a18b055',
          files: ['./src/a.ts', '.\\src\\b.ts', 'src/a.ts'],
          dependsOn: [170, 165, 170],
          nextAction: ' Review ',
          lastVerified: ' pnpm check ',
        },
        { issue: 190 },
      ],
    });
    expect(normalized).toEqual({
      version: 1,
      batch: 'retro-2026-12',
      generatedAt: '2026-12-18T18:00:00Z',
      items: [
        {
          issue: 166,
          pr: 181,
          worker: 'onboarding',
          workerStatus: 'complete',
          branch: 'feat/166',
          commit: 'a18b055',
          files: ['src/a.ts', 'src/b.ts'],
          dependsOn: [165, 170],
          nextAction: 'Review',
          lastVerified: 'pnpm check',
        },
        {
          issue: 190,
          pr: null,
          worker: null,
          workerStatus: 'unknown',
          branch: null,
          commit: null,
          files: [],
          dependsOn: [],
          nextAction: null,
          lastVerified: null,
        },
      ],
    });
  });

  it('rejects malformed, duplicated or ambiguous checkpoint data instead of guessing', () => {
    const minimal = { version: 1, items: [{ issue: 1 }] };
    const invalid: Array<[string, unknown, RegExp]> = [
      ['not an object', [], /must be a JSON object/],
      ['wrong version', { version: 2, items: [{ issue: 1 }] }, /version must be 1/],
      ['unknown top-level field', { ...minimal, item: [] }, /unknown field "item"/],
      ['missing items', { version: 1 }, /items must be a non-empty array/],
      ['empty items', { version: 1, items: [] }, /items must be a non-empty array/],
      ['bad item', { version: 1, items: ['x'] }, /item 1 must be a JSON object/],
      ['unknown item field', { version: 1, items: [{ issue: 1, dependOn: [2] }] }, /unknown field "dependOn"/],
      ['missing issue', { version: 1, items: [{ pr: 1 }] }, /positive integer issue/],
      ['duplicate issue', { version: 1, items: [{ issue: 1 }, { issue: 1 }] }, /Duplicate checkpoint issue: #1/],
      ['bad pr', { version: 1, items: [{ issue: 1, pr: 0 }] }, /pr must be a positive integer/],
      ['bad status', { version: 1, items: [{ issue: 1, workerStatus: 'done' }] }, /workerStatus must be one of/],
      ['bad files', { version: 1, items: [{ issue: 1, files: ['ok', '../outside.ts'] }] }, /stay inside the repository/],
      ['absolute file', { version: 1, items: [{ issue: 1, files: ['/etc/passwd'] }] }, /repo-relative/],
      ['bad dependency', { version: 1, items: [{ issue: 1, dependsOn: [0] }] }, /dependsOn must contain positive issue numbers/],
      ['self dependency', { version: 1, items: [{ issue: 1, dependsOn: [1] }] }, /cannot depend on itself/],
      ['bad timestamp', { ...minimal, generatedAt: 'yesterday' }, /ISO 8601 timestamp/],
      ['empty worker', { version: 1, items: [{ issue: 1, worker: '   ' }] }, /worker must be a non-empty string/],
    ];
    for (const [name, value, pattern] of invalid) {
      expect(() => validateCheckpoint(value), name).toThrow(pattern);
    }
  });
});

describe('GitHub status derivation', () => {
  it('classifies checks, prefers pending/failed over passed and keeps the newest check per name', () => {
    expect(deriveChecks(undefined)).toEqual({ status: 'unknown', failing: [], pending: [] });
    expect(deriveChecks([])).toEqual({ status: 'unknown', failing: [], pending: [] });
    expect(deriveChecks([
      rawCheck({ name: 'Unit', conclusion: 'SUCCESS' }),
      rawCheck({ name: 'Lint', conclusion: 'NEUTRAL' }),
      rawCheck({ name: 'Docs', conclusion: 'SKIPPED' }),
      { __typename: 'StatusContext', context: 'Secret history', state: 'SUCCESS' },
    ])).toEqual({ status: 'passed', failing: [], pending: [] });

    expect(deriveChecks([
      rawCheck({ name: 'CI result', conclusion: 'TIMED_OUT' }),
      rawCheck({ name: 'Typecheck & lint', status: 'IN_PROGRESS', conclusion: null }),
      { __typename: 'StatusContext', context: 'Secret history', state: 'PENDING' },
      rawCheck({ name: 'Unit', conclusion: 'SUCCESS' }),
    ])).toEqual({
      status: 'failed',
      failing: ['CI result'],
      pending: ['Secret history', 'Typecheck & lint'],
    });

    expect(deriveChecks([
      rawCheck({ name: 'Unit', status: 'COMPLETED', conclusion: null }),
    ])).toEqual({ status: 'unknown', failing: [], pending: [] });

    expect(deriveChecks([
      rawCheck({ name: 'CI result', conclusion: 'FAILURE', completedAt: '2026-12-18T10:00:00Z' }),
      rawCheck({ name: 'CI result', conclusion: 'SUCCESS', completedAt: '2026-12-18T11:00:00Z' }),
    ])).toEqual({ status: 'passed', failing: [], pending: [] });

    expect(deriveChecks([
      rawCheck({ name: 'CI result', conclusion: 'SUCCESS', completedAt: '2026-12-18T10:00:00Z' }),
      rawCheck({ name: 'CI result', conclusion: 'FAILURE', completedAt: '2026-12-18T11:00:00Z' }),
    ])).toEqual({ status: 'failed', failing: ['CI result'], pending: [] });
  });

  it('derives review status from decision and falls back to submitted reviews without assuming approval', () => {
    expect(deriveReview('APPROVED', [])).toEqual({ status: 'approved', decision: 'APPROVED' });
    expect(deriveReview(' changes_requested ', [])).toEqual({ status: 'changes-requested', decision: 'CHANGES_REQUESTED' });
    expect(deriveReview('REVIEW_REQUIRED', [])).toEqual({ status: 'pending', decision: 'REVIEW_REQUIRED' });
    expect(deriveReview('', [])).toEqual({ status: 'unknown', decision: null });
    expect(deriveReview('MYSTERY', [{ state: 'APPROVED' }])).toEqual({ status: 'unknown', decision: 'MYSTERY' });
    expect(deriveReview('', [
      { state: 'APPROVED', author: { login: 'a' }, submittedAt: '2026-12-18T10:00:00Z' },
      { state: 'COMMENTED', author: { login: 'a' }, submittedAt: '2026-12-18T11:00:00Z' },
    ])).toEqual({ status: 'approved', decision: null });
    expect(deriveReview('', [
      { state: 'APPROVED', author: { login: 'a' }, submittedAt: '2026-12-18T10:00:00Z' },
      { state: 'CHANGES_REQUESTED', author: { login: 'b' }, submittedAt: '2026-12-18T11:00:00Z' },
    ])).toEqual({ status: 'changes-requested', decision: null });
    expect(deriveReview('', [
      { state: 'APPROVED', author: { login: 'a' }, submittedAt: '2026-12-18T10:00:00Z' },
      { state: 'DISMISSED', author: { login: 'a' }, submittedAt: '2026-12-18T11:00:00Z' },
    ])).toEqual({ status: 'unknown', decision: null });
    expect(deriveReview('', [
      { state: 'COMMENTED', author: { login: 'a' }, submittedAt: '2026-12-18T10:00:00Z' },
    ])).toEqual({ status: 'commented', decision: null });
  });

  it('derives merge status from state and mergeability fields', () => {
    expect(deriveMerge(null)).toEqual({ status: 'unknown', mergeable: null, mergeStateStatus: null });
    expect(deriveMerge({ state: 'merged' })).toMatchObject({ status: 'merged' });
    expect(deriveMerge({ state: 'closed' })).toMatchObject({ status: 'closed' });
    expect(deriveMerge({ state: 'open', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })).toMatchObject({ status: 'open' });
    expect(deriveMerge({ state: 'open', isDraft: false, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }))
      .toMatchObject({ status: 'conflicts' });
    expect(deriveMerge({ state: 'open', isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' }))
      .toMatchObject({ status: 'draft' });
    expect(deriveMerge({ state: 'open', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' }))
      .toMatchObject({ status: 'behind' });
    expect(deriveMerge({ state: 'unknown' })).toMatchObject({ status: 'unknown' });
  });
});

describe('delegated batch report', () => {
  const fixtureCheckpoint: CheckpointInput = {
    version: 1,
    batch: 'retro-2026-12',
    generatedAt: '2026-12-18T18:00:00Z',
    items: [
      {
        issue: 166,
        pr: 181,
        worker: 'onboarding',
        workerStatus: 'complete',
        branch: 'feat/166',
        commit: 'a18b055',
        files: ['./src/shared.ts', 'web/app/onboarding.tsx', 'src/\\dupe.ts'],
      },
      {
        issue: 165,
        pr: 165,
        worker: 'merge-train',
        workerStatus: 'running',
        files: ['src/shared.ts', 'web/other.ts'],
        dependsOn: [166],
      },
      {
        issue: 170,
        pr: 170,
        worker: 'home',
        workerStatus: 'blocked',
        files: ['web/other.ts', 'web/app/onboarding.tsx'],
        dependsOn: [165, 999],
      },
      {
        issue: 180,
        pr: 180,
        workerStatus: 'pending',
        files: ['docs/x.md'],
      },
      {
        issue: 190,
        workerStatus: 'unknown',
        files: [],
      },
    ],
  };

  function fixtureGh() {
    return fakeGh({
      issues: {
        166: rawIssue(166, { title: 'Improve onboarding', state: 'CLOSED', stateReason: 'COMPLETED' }),
        165: rawIssue(165, { title: 'Fix merge train' }),
        170: rawIssue(170, { title: 'Default Home widgets' }),
        180: rawIssue(180, { title: 'Loading states' }),
        190: rawIssue(190, { title: 'Release visibility' }),
      },
      prs: {
        181: rawPr(181, {
          title: 'Improve onboarding PR',
          state: 'MERGED',
          mergedAt: '2026-12-17T13:13:59Z',
          reviewDecision: 'APPROVED',
        }),
        165: rawPr(165, {
          reviewDecision: '',
          reviews: [{ state: 'CHANGES_REQUESTED', author: { login: 'reviewer' }, submittedAt: '2026-12-18T12:00:00Z' }],
          statusCheckRollup: [
            rawCheck({ name: 'CI result', conclusion: 'FAILURE' }),
            rawCheck({ name: 'Typecheck & lint', status: 'IN_PROGRESS', conclusion: null }),
          ],
        }),
        170: rawPr(170, {
          mergeStateStatus: 'BEHIND',
          reviewDecision: 'REVIEW_REQUIRED',
          statusCheckRollup: [rawCheck({ name: 'CI result', status: 'QUEUED', conclusion: null })],
        }),
        180: rawPr(180, {
          mergeable: 'CONFLICTING',
          mergeStateStatus: 'DIRTY',
          reviewDecision: '',
          reviews: [{ state: 'APPROVED', author: { login: 'reviewer' }, submittedAt: '2026-12-18T12:30:00Z' }],
          statusCheckRollup: [rawCheck({ name: 'CI result', conclusion: 'FAILURE' })],
        }),
      },
    });
  }

  it('reads only issue/PR views and derives statuses, dependencies, overlaps and attention lists', async () => {
    const { runner, calls } = fixtureGh();
    const report = await buildOrchestratorStatus(fixtureCheckpoint, { runner });

    expect(calls).toEqual([
      ['issue', 'view', '166', '--json', ISSUE_VIEW_FIELDS],
      ['pr', 'view', '181', '--json', PR_VIEW_FIELDS],
      ['issue', 'view', '165', '--json', ISSUE_VIEW_FIELDS],
      ['pr', 'view', '165', '--json', PR_VIEW_FIELDS],
      ['issue', 'view', '170', '--json', ISSUE_VIEW_FIELDS],
      ['pr', 'view', '170', '--json', PR_VIEW_FIELDS],
      ['issue', 'view', '180', '--json', ISSUE_VIEW_FIELDS],
      ['pr', 'view', '180', '--json', PR_VIEW_FIELDS],
      ['issue', 'view', '190', '--json', ISSUE_VIEW_FIELDS],
    ]);
    expect(calls.every((args) => args[0] === 'issue' || args[0] === 'pr')).toBe(true);
    expect(calls.every((args) => args[1] === 'view')).toBe(true);

    expect(report.batch).toBe('retro-2026-12');
    expect(report.ok).toBe(true);
    expect(report.exitCode).toBe(0);
    expect(report.errors).toEqual([]);

    const onboarding = item(report, 166);
    expect(onboarding).toMatchObject({
      issue: {
        number: 166,
        state: 'closed',
        stateReason: 'completed',
        title: 'Improve onboarding',
        url: 'https://github.com/owner/repo/issues/166',
      },
      pr: {
        number: 181,
        state: 'merged',
        isDraft: false,
        title: 'Improve onboarding PR',
        mergedAt: '2026-12-17T13:13:59Z',
      },
      worker: { name: 'onboarding', status: 'complete', branch: 'feat/166', commit: 'a18b055' },
      review: { status: 'approved', decision: 'APPROVED' },
      ci: { status: 'passed', failing: [], pending: [] },
      merge: { status: 'merged' },
      files: ['src/shared.ts', 'web/app/onboarding.tsx', 'src/dupe.ts'],
      dependencies: [],
      blockedBy: [],
      overlapsWith: [165, 170],
      errors: [],
    });

    const mergeTrain = item(report, 165);
    expect(mergeTrain).toMatchObject({
      review: { status: 'changes-requested', decision: null },
      ci: { status: 'failed', failing: ['CI result'], pending: ['Typecheck & lint'] },
      merge: { status: 'open' },
      dependencies: [{ issue: 166, status: 'satisfied' }],
      blockedBy: [],
      overlapsWith: [166, 170],
    });

    const home = item(report, 170);
    expect(home).toMatchObject({
      review: { status: 'pending', decision: 'REVIEW_REQUIRED' },
      ci: { status: 'pending', failing: [], pending: ['CI result'] },
      merge: { status: 'behind' },
      dependencies: [
        { issue: 165, status: 'pending' },
        { issue: 999, status: 'unknown' },
      ],
      blockedBy: [165, 999],
      overlapsWith: [165, 166],
    });

    const loading = item(report, 180);
    expect(loading).toMatchObject({
      review: { status: 'approved', decision: null },
      ci: { status: 'failed', failing: ['CI result'], pending: [] },
      merge: { status: 'conflicts' },
      overlapsWith: [],
    });

    const noPr = item(report, 190);
    expect(noPr).toMatchObject({
      pr: null,
      worker: { name: null, status: 'unknown', branch: null, commit: null },
      review: { status: 'unknown', decision: null },
      ci: { status: 'unknown', failing: [], pending: [] },
      merge: { status: 'unknown', mergeable: null, mergeStateStatus: null },
      overlapsWith: [],
      errors: [],
    });

    expect(report.overlaps).toEqual([
      { issues: [165, 166], files: ['src/shared.ts'] },
      { issues: [165, 170], files: ['web/other.ts'] },
      { issues: [166, 170], files: ['web/app/onboarding.tsx'] },
    ]);
    expect(report.blocked).toEqual([
      {
        issue: 170,
        waitingOn: [
          { issue: 165, status: 'pending' },
          { issue: 999, status: 'unknown' },
        ],
      },
    ]);
    expect(report.outstandingApprovals).toEqual([
      { issue: 165, pr: 165, review: 'changes-requested' },
      { issue: 170, pr: 170, review: 'pending' },
    ]);
    expect(report.stalledBranches).toEqual([
      { issue: 170, pr: 170, status: 'behind' },
      { issue: 180, pr: 180, status: 'conflicts' },
    ]);
    expect(report.repeatedCiFailures).toEqual([{ check: 'CI result', issues: [165, 180] }]);

    const text = formatText(report);
    expect(text).toContain('Batch: retro-2026-12 — 5 items, checkpoint 2026-12-18T18:00:00Z');
    expect(text).toContain('ISSUE');
    expect(text).toContain('#166   #181  Complete  Approved           Passed   Merged     Improve onboarding');
    expect(text).toContain('#190   —     Unknown   —                  —        —          Release visibility');
    expect(text).toContain('Blocked:\n- #170 waits on #165 (pending), #999 (unknown)');
    expect(text).toContain('Overlaps:\n- #165 and #166 share `src/shared.ts`');
    expect(text).toContain('Stalled branches:\n- #170 (PR #170) — behind\n- #180 (PR #180) — conflicts');
    expect(text).toContain('Repeated CI failures:\n- `CI result` failed on #165, #180');
    expect(text).toContain('Outstanding approvals:\n- #165 (PR #165) — Changes requested\n- #170 (PR #170) — Pending');
    expect(text).not.toContain('Errors:');
  });

  it('reports read errors as unknowns, keeps other items and exits 1 without leaking later error lines', async () => {
    const checkpoint: CheckpointInput = {
      version: 1,
      items: [
        { issue: 1, pr: 11, workerStatus: 'complete' },
        { issue: 2, pr: 12, workerStatus: 'running' },
      ],
    };
    const longError = `gh: rate limit exceeded ${'x'.repeat(250)}\nretry later with secret-token`;
    const { runner } = fakeGh({
      issues: { 2: rawIssue(2, { title: 'Still readable' }) },
      prs: { 12: rawPr(12, { state: 'OPEN' }) },
      failIssue: { 1: failure('HTTP 404: Not Found\nsecond line') },
      failPr: { 11: failure(longError) },
    });
    const report = await buildOrchestratorStatus(checkpoint, { runner });

    expect(report.ok).toBe(false);
    expect(report.exitCode).toBe(1);
    expect(report.errors).toHaveLength(2);
    expect(report.errors[0]).toEqual({ issue: 1, source: 'issue', message: 'HTTP 404: Not Found' });
    expect(report.errors[1]?.issue).toBe(1);
    expect(report.errors[1]?.source).toBe('pr');
    expect(report.errors[1]?.message).toHaveLength(200);
    expect(report.errors[1]?.message.endsWith('...')).toBe(true);

    const failed = item(report, 1);
    expect(failed.issue).toMatchObject({ number: 1, state: 'unknown', title: null, url: null });
    expect(failed.pr).toMatchObject({ number: 11, state: 'unknown', title: null, url: null });
    expect(failed.review.status).toBe('unknown');
    expect(failed.ci.status).toBe('unknown');
    expect(failed.merge.status).toBe('unknown');
    expect(failed.worker.status).toBe('complete');
    expect(failed.errors).toEqual([
      { source: 'issue', message: 'HTTP 404: Not Found' },
      { source: 'pr', message: report.errors[1]?.message },
    ]);
    expect(item(report, 2)).toMatchObject({
      issue: { state: 'open', title: 'Still readable' },
      pr: { state: 'open' },
      merge: { status: 'open' },
      errors: [],
    });

    const text = formatText(report);
    expect(text).toContain('Errors:\n- #1 issue read failed: HTTP 404: Not Found');
    expect(text).toContain('#1 pr read failed: gh: rate limit exceeded');
    expect(text).not.toContain('second line');
    expect(text).not.toContain('retry later');
    expect(text).not.toContain('secret-token');
  });

  it('treats invalid JSON from gh as a read error instead of crashing', async () => {
    const checkpoint: CheckpointInput = { version: 1, items: [{ issue: 1 }] };
    const runner = async (): Promise<string> => 'not json';
    const report = await buildOrchestratorStatus(checkpoint, { runner });
    expect(report.exitCode).toBe(1);
    expect(report.errors).toEqual([{
      issue: 1,
      source: 'issue',
      message: 'gh returned invalid JSON for issue view.',
    }]);
    expect(report.items[0]?.issue.state).toBe('unknown');
  });
});

describe('CLI', () => {
  const checkpoint: CheckpointInput = {
    version: 1,
    batch: 'cli-test',
    items: [{ issue: 166, pr: 181, workerStatus: 'complete' }],
  };

  it('parses flags and prints usage for --help', async () => {
    expect(parseCliArgs(['--checkpoint', 'batch.json', '--json'])).toEqual({
      help: false,
      json: true,
      checkpoint: 'batch.json',
    });
    expect(parseCliArgs(['--checkpoint=batch.json'])).toEqual({
      help: false,
      json: false,
      checkpoint: 'batch.json',
    });
    expect(parseCliArgs(['--json']).error).toMatch(/Missing required --checkpoint/);
    expect(parseCliArgs(['--checkpoint']).error).toMatch(/Missing file path/);
    expect(parseCliArgs(['--checkpoint', '--json']).error).toMatch(/Missing file path/);
    expect(parseCliArgs(['--unknown']).error).toMatch(/Unknown argument/);

    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCli(['--help'], {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      runner: async () => { throw new Error('Should not call gh for --help'); },
    });
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain('Usage: node scripts/orchestrator-status.mjs --checkpoint <file> [--json]');
    expect(stderr).toEqual([]);
  });

  it('returns 2 for bad arguments and invalid checkpoints without calling gh', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    let calls = 0;
    const runner = async (): Promise<string> => {
      calls += 1;
      return '';
    };

    const badArgs = await runCli([], {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      runner,
    });
    expect(badArgs).toBe(2);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('Missing required --checkpoint <file>.');
    expect(stderr.join('\n')).toContain('Usage: node scripts/orchestrator-status.mjs');

    stderr.length = 0;
    const badCheckpoint = await runCli(['--checkpoint', 'bad.json'], {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      runner,
      readCheckpoint: () => ({ version: 2, items: [{ issue: 1 }] }),
    });
    expect(badCheckpoint).toBe(2);
    expect(stderr.join('\n')).toBe('Checkpoint error: Checkpoint version must be 1.');
    expect(calls).toBe(0);
  });

  it('prints JSON or text reports and exits 0 or 1 from the report', async () => {
    const { runner } = fakeGh({
      issues: { 166: rawIssue(166, { state: 'CLOSED', stateReason: 'COMPLETED' }) },
      prs: { 181: rawPr(181, { state: 'MERGED', reviewDecision: 'APPROVED' }) },
    });
    const jsonOut: string[] = [];
    const jsonErr: string[] = [];
    const jsonCode = await runCli(['--checkpoint', 'batch.json', '--json'], {
      runner,
      readCheckpoint: () => checkpoint,
      stdout: (line) => jsonOut.push(line),
      stderr: (line) => jsonErr.push(line),
    });
    expect(jsonCode).toBe(0);
    expect(jsonErr).toEqual([]);
    const parsed = JSON.parse(jsonOut.join('\n')) as OrchestratorReport;
    expect(parsed.batch).toBe('cli-test');
    expect(parsed.items[0]?.merge.status).toBe('merged');
    expect(parsed.exitCode).toBe(0);

    const textOut: string[] = [];
    const textCode = await runCli(['--checkpoint', 'batch.json'], {
      runner,
      readCheckpoint: () => checkpoint,
      stdout: (line) => textOut.push(line),
      stderr: () => {},
    });
    expect(textCode).toBe(0);
    expect(textOut.join('\n')).toContain('Batch: cli-test — 1 item');
    expect(textOut.join('\n')).toContain('#166   #181  Complete  Approved  Passed  Merged');

    const errorOut: string[] = [];
    const errorCode = await runCli(['--checkpoint', 'batch.json', '--json'], {
      runner: async () => { throw failure('gh: offline'); },
      readCheckpoint: () => checkpoint,
      stdout: (line) => errorOut.push(line),
      stderr: (line) => { throw new Error(`Unexpected stderr: ${line}`); },
    });
    expect(errorCode).toBe(1);
    const errorReport = JSON.parse(errorOut.join('\n')) as OrchestratorReport;
    expect(errorReport.ok).toBe(false);
    expect(errorReport.errors).toEqual([
      { issue: 166, source: 'issue', message: 'gh: offline' },
      { issue: 166, source: 'pr', message: 'gh: offline' },
    ]);
  });

  it('reads a checkpoint from a file and reports malformed JSON cleanly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orchestrator-status-'));
    try {
      const goodPath = join(dir, 'checkpoint.json');
      const badPath = join(dir, 'bad.json');
      writeFileSync(goodPath, JSON.stringify(checkpoint), 'utf8');
      writeFileSync(badPath, '{ not json', 'utf8');
      expect(readCheckpointFile(goodPath)).toEqual(checkpoint);
      expect(() => readCheckpointFile(badPath)).toThrow(/not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
