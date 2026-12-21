// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOWNLOAD_URL, REPO_URL } from '../web/lib/site';
import {
  inspectReleaseRun,
  planRecoveryDispatch,
  type RecoveryArtifactsResponse,
  type RecoveryJob,
  type RecoveryJobsResponse,
  type RecoveryRun,
} from '../scripts/vercel-recovery.mjs';

const repo = 'slimabbadi/izipply';
const tag = 'v1.2.3';
const headSha = 'a'.repeat(40);
const target = 'demo';

interface FixtureOverrides {
  repo?: string;
  runId?: string;
  tag?: string;
  target?: string;
  headSha?: string;
  run?: Partial<RecoveryRun>;
  job?: Partial<RecoveryJob>;
  jobs?: Partial<RecoveryJobsResponse>;
  artifacts?: Partial<RecoveryArtifactsResponse>;
}

function fixture(overrides: FixtureOverrides = {}) {
  const run: RecoveryRun = {
    id: 123,
    repository: { full_name: repo },
    head_repository: { full_name: repo },
    event: 'push',
    path: '.github/workflows/release.yml',
    head_branch: tag,
    head_sha: headSha,
    pull_requests: [],
    status: 'completed',
    conclusion: 'failure',
    run_attempt: 2,
    ...overrides.run,
  };
  const job: RecoveryJob = {
    name: `Deploy the ${target}`,
    status: 'completed',
    conclusion: 'failure',
    run_attempt: 2,
    steps: [
      { name: 'Prepare the deployment without switching the domain', conclusion: 'success' },
      { name: 'Save the deployment IDs for runner-loss recovery', conclusion: 'success' },
      { name: 'Promote, check the live address, and switch back if it fails', conclusion: 'failure' },
    ],
    ...overrides.job,
  };
  const jobs: RecoveryJobsResponse = { total_count: 1, jobs: [job], ...overrides.jobs };
  const artifacts: RecoveryArtifactsResponse = {
    total_count: 1,
    artifacts: [{ name: `vercel-release-state-${target}-2`, expired: false }],
    ...overrides.artifacts,
  };
  return {
    repo: overrides.repo ?? repo,
    runId: overrides.runId ?? '123',
    tag: overrides.tag ?? tag,
    target: overrides.target ?? target,
    headSha: overrides.headSha ?? headSha,
    run,
    jobs,
    artifacts,
  };
}

describe('vercel release recovery validation', () => {
  it('recovers only the recorded candidate from a failed trusted release run', () => {
    expect(inspectReleaseRun(fixture())).toEqual({
      action: 'recover',
      artifact: 'vercel-release-state-demo-2',
      attempt: 2,
    });
  });

  it.each(['failure', 'cancelled', 'timed_out'] as const)(
    'recovers a runner lost during promotion when the job ended %s and the step is still in progress with no conclusion',
    (jobConclusion) => {
      expect(inspectReleaseRun(fixture({
        run: { conclusion: jobConclusion },
        job: {
          status: 'completed',
          conclusion: jobConclusion,
          steps: [
            { name: 'Prepare the deployment without switching the domain', status: 'completed', conclusion: 'success' },
            { name: 'Save the deployment IDs for runner-loss recovery', status: 'completed', conclusion: 'success' },
            {
              name: 'Promote, check the live address, and switch back if it fails',
              status: 'in_progress',
              conclusion: null,
            },
          ],
        },
      }))).toEqual({
        action: 'recover',
        artifact: 'vercel-release-state-demo-2',
        attempt: 2,
      });
    },
  );

  it('requires valid state for a runner-lost promotion and refuses ambiguous step states', () => {
    const runnerLost = fixture({
      run: { conclusion: 'cancelled' },
      job: {
        status: 'completed',
        conclusion: 'cancelled',
        steps: [{
          name: 'Promote, check the live address, and switch back if it fails',
          status: 'in_progress',
          conclusion: null,
        }],
      },
    });
    expect(() => inspectReleaseRun({
      ...runnerLost,
      artifacts: { total_count: 0, artifacts: [] },
    })).toThrow('No unexpired state artifact');
    expect(() => inspectReleaseRun({
      ...runnerLost,
      artifacts: {
        total_count: 1,
        artifacts: [{ name: `vercel-release-state-${target}-2`, expired: true }],
      },
    })).toThrow('has expired');

    const ambiguousSteps: NonNullable<RecoveryJob['steps']>[] = [
      [{ name: 'Promote, check the live address, and switch back if it fails', status: 'queued', conclusion: null }],
      [{ name: 'Promote, check the live address, and switch back if it fails', status: 'completed', conclusion: null }],
      [{ name: 'Promote, check the live address, and switch back if it fails', status: 'in_progress' }],
      [{ name: 'Promote, check the live address, and switch back if it fails', status: 'in_progress', conclusion: 'weird' }],
    ];
    for (const steps of ambiguousSteps) {
      expect(() => inspectReleaseRun(fixture({
        job: { conclusion: 'failure', steps },
      }))).toThrow('not an interrupted result');
    }
  });

  it('never rolls back a successful release or promotion', () => {
    expect(inspectReleaseRun(fixture({ run: { conclusion: 'success' } }))).toEqual({
      action: 'skip',
      reason: 'the release run already succeeded',
    });
    expect(inspectReleaseRun(fixture({ job: { conclusion: 'success' } }))).toEqual({
      action: 'skip',
      reason: 'the deploy job already succeeded',
    });
    expect(inspectReleaseRun(fixture({
      job: {
        conclusion: 'failure',
        steps: [{
          name: 'Promote, check the live address, and switch back if it fails',
          conclusion: 'success',
        }],
      },
    }))).toEqual({ action: 'skip', reason: 'the promotion already succeeded' });
  });

  it('does nothing when no state was recorded before promotion started', () => {
    expect(inspectReleaseRun(fixture({
      job: {
        conclusion: 'failure',
        steps: [
          { name: 'Prepare the deployment without switching the domain', conclusion: 'failure' },
          { name: 'Promote, check the live address, and switch back if it fails', conclusion: 'skipped' },
        ],
      },
      artifacts: { total_count: 0, artifacts: [] },
    }))).toEqual({ action: 'skip', reason: 'the promotion did not start' });
  });

  it('fails closed on untrusted workflows, refs, commits, events and pull requests', () => {
    const bad = [
      { run: { path: '.github/workflows/other.yml' } },
      { run: { event: 'pull_request' } },
      { run: { head_repository: { full_name: 'fork/izipply' } } },
      { run: { repository: { full_name: 'fork/izipply' } } },
      { run: { head_branch: 'master' } },
      { run: { head_sha: 'b'.repeat(40) } },
      { run: { pull_requests: [{ number: 1 }] } },
      { run: { status: 'in_progress' } },
      { run: { conclusion: 'skipped' } },
      { run: { id: 999 } },
    ];
    for (const override of bad) {
      expect(() => inspectReleaseRun(fixture(override))).toThrow(/run|repository|workflow|tag|commit|pull request|conclusion/);
    }
    expect(() => inspectReleaseRun(fixture({ tag: 'main' }))).toThrow('Invalid release tag');
    expect(() => inspectReleaseRun(fixture({ target: 'production' }))).toThrow('Invalid recovery target');
    expect(() => inspectReleaseRun(fixture({ headSha: 'not-a-sha' }))).toThrow('Invalid checked-out tag commit');
    expect(() => inspectReleaseRun(fixture({ runId: '../123' }))).toThrow('Invalid run_id');
  });

  it('fails closed on incomplete jobs, missing or expired state, or unknown step results', () => {
    const jobs = fixture().jobs.jobs ?? [];
    expect(() => inspectReleaseRun(fixture({ jobs: { total_count: 2, jobs } })))
      .toThrow('jobs response is incomplete');
    expect(() => inspectReleaseRun(fixture({
      job: { run_attempt: 1 },
    }))).toThrow('not from the latest run attempt');
    expect(() => inspectReleaseRun(fixture({
      artifacts: { total_count: 0, artifacts: [] },
    }))).toThrow('No unexpired state artifact');
    expect(() => inspectReleaseRun(fixture({
      artifacts: { total_count: 1, artifacts: [{ name: `vercel-release-state-${target}-2`, expired: true }] },
    }))).toThrow('has expired');
    expect(inspectReleaseRun(fixture({
      job: {
        conclusion: 'failure',
        steps: [
          { name: 'Promote, check the live address, and switch back if it fails', conclusion: 'success' },
        ],
      },
      artifacts: { total_count: 0, artifacts: [] },
    }))).toEqual({ action: 'skip', reason: 'the promotion already succeeded' });
    expect(inspectReleaseRun(fixture({
      job: {
        conclusion: 'failure',
        steps: [
          { name: 'Promote, check the live address, and switch back if it fails', conclusion: 'success' },
        ],
      },
      artifacts: { total_count: 1, artifacts: [{ name: 'vercel-release-state-demo-2', expired: true }] },
    }))).toEqual({ action: 'skip', reason: 'the promotion already succeeded' });
    expect(() => inspectReleaseRun(fixture({
      job: {
        conclusion: 'failure',
        steps: [{ name: 'Promote, check the live address, and switch back if it fails', conclusion: 'weird' }],
      },
    }))).toThrow('not an interrupted result');
  });

  it('runs the inspect CLI against gh API fixtures and writes only validated outputs', () => {
    const work = mkdtempSync(join(tmpdir(), 'vercel-recovery-'));
    try {
      const bin = join(work, 'bin');
      const fixtures = join(work, 'fixtures');
      const gh = join(bin, 'gh');
      const out = join(work, 'output');
      mkdirSync(bin, { recursive: true });
      mkdirSync(fixtures, { recursive: true });
      const data = fixture();
      writeFileSync(join(fixtures, 'run.json'), JSON.stringify(data.run));
      writeFileSync(join(fixtures, 'jobs.json'), JSON.stringify(data.jobs));
      writeFileSync(join(fixtures, 'artifacts.json'), JSON.stringify(data.artifacts));
      writeFileSync(gh, `#!/usr/bin/env bash
set -euo pipefail
[ "$1" = api ] || exit 2
case "$2" in
  */actions/runs/123) cat "$FIXTURES/run.json" ;;
  */actions/runs/123/jobs*) cat "$FIXTURES/jobs.json" ;;
  */actions/runs/123/artifacts*) cat "$FIXTURES/artifacts.json" ;;
  *) echo "unexpected endpoint $2" >&2; exit 1 ;;
esac
`);
      chmodSync(gh, 0o755);
      writeFileSync(out, '');
      const result = spawnSync(process.execPath, [
        'scripts/vercel-recovery.mjs', 'inspect',
        '--repo', repo, '--run-id', '123', '--tag', tag, '--target', target,
        '--head-sha', headSha, '--github-output', out,
      ], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          FIXTURES: fixtures,
          GH_TOKEN: 'fake',
        },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Recovering demo');
      expect(readFileSync(out, 'utf8')).toBe(
        'action=recover\nartifact=vercel-release-state-demo-2\nattempt=2\n',
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe('dispatcher validation and dispatch CLI', () => {
  it('plans tag-scoped dispatch only for trusted failed runs with unexpired state artifacts', () => {
    const data = fixture();
    const base = {
      repo,
      runId: '123',
      tag,
      headSha,
      tagSha: headSha,
      run: data.run,
      workflowAtTag: true,
      artifacts: data.artifacts,
    };
    expect(planRecoveryDispatch(base)).toEqual({ targets: ['demo'], message: undefined });
    expect(planRecoveryDispatch({ ...base, run: { ...data.run, conclusion: 'success' } }))
      .toEqual({ targets: [], message: 'the release run already succeeded' });
    expect(() => planRecoveryDispatch({ ...base, tagSha: 'b'.repeat(40) })).toThrow('no longer points');
    expect(planRecoveryDispatch({ ...base, workflowAtTag: false }))
      .toEqual({ targets: [], message: 'release tag v1.2.3 predates the recovery workflow; use the Vercel dashboard' });
    expect(planRecoveryDispatch({
      ...base,
      artifacts: {
        total_count: 2,
        artifacts: [
          { name: 'vercel-release-state-demo-2', expired: false },
          { name: 'vercel-release-state-site-2', expired: false },
        ],
      },
    })).toEqual({ targets: ['demo', 'site'], message: undefined });
    expect(planRecoveryDispatch({
      ...base,
      artifacts: { total_count: 1, artifacts: [{ name: 'vercel-release-state-demo-2', expired: true }] },
    })).toEqual({ targets: [], message: 'no unexpired deployment state artifact exists' });
    expect(() => planRecoveryDispatch({ ...base, run: { ...data.run, event: 'pull_request' } }))
      .toThrow('not push');
    expect(() => planRecoveryDispatch({ ...base, run: { ...data.run, path: '.github/workflows/other.yml' } }))
      .toThrow('not .github/workflows/release.yml');
    expect(() => planRecoveryDispatch({ ...base, run: { ...data.run, pull_requests: [{ number: 1 }] } }))
      .toThrow('pull request');
  });

  it('dispatches only the matching tag and target through the fake gh CLI', () => {
    const work = mkdtempSync(join(tmpdir(), 'vercel-dispatch-'));
    try {
      const bin = join(work, 'bin');
      const fixtures = join(work, 'fixtures');
      const gh = join(bin, 'gh');
      const calls = join(work, 'calls');
      mkdirSync(bin, { recursive: true });
      mkdirSync(fixtures, { recursive: true });
      const data = fixture();
      writeFileSync(join(fixtures, 'commit.json'), JSON.stringify({ sha: headSha }));
      writeFileSync(join(fixtures, 'run.json'), JSON.stringify(data.run));
      writeFileSync(join(fixtures, 'artifacts.json'), JSON.stringify(data.artifacts));
      writeFileSync(calls, '');
      writeFileSync(gh, `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = workflow ]; then
  printf 'workflow %s\n' "$*" >> "$CALLS"
  exit 0
fi
[ "$1" = api ] || exit 2
case "$2" in
  */commits/refs/tags/v1.2.3) cat "$FIXTURES/commit.json" ;;
  */actions/runs/123) cat "$FIXTURES/run.json" ;;
  */contents/.github/workflows/recover-vercel-release.yml?ref=refs/tags/v1.2.3) echo '{}' ;;
  */actions/runs/123/artifacts*) cat "$FIXTURES/artifacts.json" ;;
  *) echo "unexpected endpoint $2" >&2; exit 1 ;;
esac
`);
      chmodSync(gh, 0o755);
      const result = spawnSync(process.execPath, [
        'scripts/vercel-recovery.mjs', 'dispatch',
        '--repo', repo, '--run-id', '123', '--tag', tag, '--head-sha', headSha,
      ], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FIXTURES: fixtures, CALLS: calls, GH_TOKEN: 'fake' },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Dispatched demo recovery at v1.2.3.');
      expect(readFileSync(calls, 'utf8')).toBe(
        'workflow workflow run recover-vercel-release.yml --repo slimabbadi/izipply --ref refs/tags/v1.2.3 -f tag=v1.2.3 -f run_id=123 -f target=demo\n',
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

});

describe('the release’s extension download', () => {
  it('is attached under the name the site’s download button links to', () => {
    const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    const config = readFileSync(new URL('../wxt.config.ts', import.meta.url), 'utf8');
    const asset = DOWNLOAD_URL.replace(`${REPO_URL}/releases/latest/download/`, '');
    expect(asset).toBe('izipply-chrome.zip');
    expect(config).toContain(`artifactTemplate: '${asset.replace('chrome', '{{browser}}')}'`);
    expect(release).toContain(`path: dist/${asset}`);
    expect(release).toContain(`gh release create "$TAG" ${asset} `);
    expect(release).toMatch(/^ {2}publish:\r?\n {4}needs: \[image, extension\]/m);
  });
});

describe('release recovery workflow guards', () => {
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const recovery = readFileSync(new URL('../.github/workflows/recover-vercel-release.yml', import.meta.url), 'utf8');

  it('uploads only the non-secret deployment state between prepare and promote', () => {
    const prepare = release.indexOf('deploy/vercel-release.sh --prepare');
    const upload = release.indexOf('uses: actions/upload-artifact@v7', prepare);
    const promote = release.indexOf('deploy/vercel-release.sh --promote');
    const recover = release.indexOf('deploy/vercel-release.sh --recover');
    expect(prepare).toBeGreaterThan(0);
    expect(upload).toBeGreaterThan(prepare);
    expect(promote).toBeGreaterThan(upload);
    expect(recover).toBeGreaterThan(promote);
    expect(release).toContain('name: vercel-release-state-${{ matrix.target }}-${{ github.run_attempt }}');
    expect(release).toContain('path: ${{ runner.temp }}/vercel-release-${{ matrix.target }}.state');
    expect(release).toContain('if-no-files-found: error');
    expect(release).toMatch(/concurrency:\n {6}group: vercel-recovery-\$\{\{ matrix\.target \}\}/);
    expect(release).not.toMatch(/VERCEL_TOKEN.*state/i);
  });

  it('pins automatic recovery to completed failed pushes of the Release workflow from this repository', () => {
    expect(recovery).toContain('workflows: [Release]');
    expect(recovery).toContain('types: [completed]');
    expect(recovery).toContain("github.event.workflow_run.event == 'push'");
    expect(recovery).toContain("github.event.workflow_run.path == '.github/workflows/release.yml'");
    expect(recovery).toContain('github.event.workflow_run.head_repository.full_name == github.repository');
    expect(recovery).toContain("startsWith(github.event.workflow_run.head_branch, 'v')");
    expect(recovery).toContain('github.event.workflow_run.conclusion == \'failure\'');
    expect(recovery).toContain('github.event.workflow_run.conclusion == \'cancelled\'');
    expect(recovery).toContain('github.event.workflow_run.conclusion == \'timed_out\'');
    expect(recovery).toContain('node scripts/vercel-recovery.mjs dispatch');
    expect(recovery).not.toMatch(/^\s*pull_request:/m);
  });

  it('installs the pinned Vercel CLI before rolling back with the tag-scoped environment', () => {
    const install = recovery.indexOf('npm install --global vercel@69.4.0');
    const rollback = recovery.indexOf('deploy/vercel-release.sh --recover');
    expect(install).toBeGreaterThan(0);
    expect(rollback).toBeGreaterThan(install);
    expect(recovery).toContain('name: Install the pinned Vercel CLI');
    expect(recovery).toMatch(/name: Install the pinned Vercel CLI\n\s+if: steps\.verify\.outputs\.action == 'recover'\n\s+run: npm install --global vercel@69\.4\.0/);
  });

  it('keeps production tokens in tag-gated environments and only on the final recovery step', () => {
    expect(recovery).toMatch(/\n  recover:[\s\S]*environment: vercel-\$\{\{ inputs\.target \}\}/);
    expect(recovery).toContain("github.ref_type == 'tag'");
    expect(recovery).toContain("startsWith(github.ref, 'refs/tags/v')");
    expect(recovery).toContain('inputs.tag == github.ref_name');
    expect(recovery).toContain('inputs.target == \'demo\' || inputs.target == \'site\'');
    expect(recovery).toContain('actions: read');
    expect(recovery).toContain('persist-credentials: false');
    const secretRefs = recovery.match(/secrets\.VERCEL_TOKEN/g) ?? [];
    expect(secretRefs).toHaveLength(1);
    const secretAt = recovery.indexOf('secrets.VERCEL_TOKEN');
    expect(recovery.slice(secretAt)).toContain('deploy/vercel-release.sh --recover "$TARGET"');
    expect(recovery.indexOf('scripts/vercel-recovery.mjs inspect')).toBeLessThan(recovery.indexOf('gh run download'));
    expect(recovery.indexOf('gh run download')).toBeLessThan(secretAt);
  });
});
