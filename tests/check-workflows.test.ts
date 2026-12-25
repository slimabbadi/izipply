// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkActionContent, checkWorkflowContent, checkWorkflowsDir } from '../scripts/check-workflows.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';

const validWorkflow = `name: CI

on:
  push:
    branches: [master]
  pull_request:

concurrency:
  group: ci-\${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}

jobs:
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
      - uses: actions/setup-node@${SHA} # v7.2.0
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm test

  reusable:
    uses: ./.github/workflows/other.yml
`;

describe('check-workflows guard', () => {
  it('accepts a valid workflow with concurrency, timeout-minutes, setup-node cache, and scoped push', () => {
    expect(checkWorkflowContent('valid.yml', validWorkflow)).toEqual([]);
  });

  it('rejects a workflow missing top-level concurrency', () => {
    const missing = validWorkflow.replace(/concurrency:[\s\S]*?\n\n/, '');
    const problems = checkWorkflowContent('no-concurrency.yml', missing);
    expect(problems).toEqual([expect.stringContaining('missing top-level concurrency')]);
  });

  it('rejects unconditional cancel-in-progress: true on a push workflow', () => {
    const unsafeCancel = validWorkflow.replace(
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
      'cancel-in-progress: true',
    );
    const problems = checkWorkflowContent('unsafe-cancel.yml', unsafeCancel);
    expect(problems).toEqual([expect.stringContaining('cancel-in-progress: true')]);
  });

  it('allows cancel-in-progress: true on a pull_request-only workflow', () => {
    const prOnly = `name: PR only
on:
  pull_request:
concurrency:
  group: pr-\${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  check:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - run: echo ok
`;
    expect(checkWorkflowContent('pr-only.yml', prOnly)).toEqual([]);
  });

  it('rejects duplicate pull_request + wildcard push triggers', () => {
    const dupWildcard = validWorkflow.replace('branches: [master]', "branches: ['**']");
    expect(checkWorkflowContent('dup.yml', dupWildcard)).toEqual([
      expect.stringContaining('runs CI twice per PR commit'),
    ]);

    const dupInline = validWorkflow.replace(/on:\n  push:\n    branches: \[master\]\n  pull_request:/, 'on: [push, pull_request]');
    expect(checkWorkflowContent('dup-inline.yml', dupInline)).toEqual([
      expect.stringContaining('unrestricted push'),
    ]);
  });

  it('allows push to master only alongside pull_request, in flow or block form', () => {
    const block = validWorkflow.replace('    branches: [master]', '    branches:\n      - master');
    expect(checkWorkflowContent('block.yml', block)).toEqual([]);

    for (const branches of ["[master, 'wip/**']", "[master, 'feature/**']", '[master, feature]']) {
      const extra = validWorkflow.replace('branches: [master]', `branches: ${branches}`);
      expect(checkWorkflowContent('extra.yml', extra), branches).toEqual([expect.stringContaining('runs CI twice per PR commit')]);
    }
  });

  it('rejects a non-reusable job without timeout-minutes', () => {
    const noTimeout = validWorkflow.replace('    timeout-minutes: 10\n', '');
    const problems = checkWorkflowContent('no-timeout.yml', noTimeout);
    expect(problems).toEqual([expect.stringContaining('job "test" is missing a positive timeout-minutes')]);
  });

  it('rejects actions/setup-node without a cache', () => {
    const noCache = validWorkflow.replace('          cache: pnpm\n', '');
    const problems = checkWorkflowContent('no-cache.yml', noCache);
    expect(problems).toEqual([expect.stringContaining('actions/setup-node without a cache')]);
  });

  it('rejects a ci-result gate that does not need every job, and ignores jobs that always run', () => {
    const gate = (needs: string) => `${validWorkflow}
  summary:
    if: always()
    needs: [test]
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - run: echo done

  ci-result:
    if: always()
    needs: [${needs}]
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - run: echo ok
`;
    expect(checkWorkflowContent('gate.yml', gate('test, reusable'))).toEqual([]);
    expect(checkWorkflowContent('gate.yml', gate('test'))).toEqual([
      expect.stringContaining('the ci-result gate does not need job "reusable"'),
    ]);
  });

  it('rejects --repeat-each, which reruns e2e tests on their own leftover data', () => {
    const repeated = validWorkflow.replace('      - run: pnpm test\n', '      - run: pnpm exec playwright test --repeat-each=3\n');
    expect(checkWorkflowContent('hunt.yml', repeated)).toEqual([expect.stringContaining('uses --repeat-each')]);
  });

  it('rejects an action that is not pinned to a full commit SHA, wherever uses: stands', () => {
    const checkout = `- uses: actions/checkout@${SHA} # v7.0.1`;
    for (const [unpinned, name] of [
      ['- uses: actions/checkout@v7', 'actions/checkout@v7'],
      ['- uses: actions/checkout@3d3c42e # v7.0.1', 'actions/checkout@3d3c42e'],
      ["- uses: 'actions/checkout@main'", 'actions/checkout@main'],
      ['- { uses: actions/checkout@v7 }', 'actions/checkout@v7'],
      ['- uses: docker://alpine:3', 'docker://alpine:3'],
    ] as const) {
      expect(checkWorkflowContent('tag.yml', validWorkflow.replace(checkout, unpinned)), unpinned)
        .toEqual([expect.stringContaining(`"${name}" is not pinned`)]);
    }
    const reusable = validWorkflow.replace('uses: ./.github/workflows/other.yml', 'uses: owner/repo/.github/workflows/other.yml@v2');
    expect(checkWorkflowContent('called.yml', reusable)).toEqual([expect.stringContaining('is not pinned')]);
  });

  it('rejects cache-to in a workflow that tags trigger', () => {
    const tagged = (on: string, step: string) => `on:${on}
concurrency: release
jobs:
  image:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      ${step}
`;
    const action = `- uses: docker/build-push-action@${SHA}
        with:
          cache-to: type=gha,scope=web`;
    for (const on of ["\n  push:\n    tags: ['v*']", ' push', '\n  push:']) {
      for (const step of [action, '- run: docker buildx build --cache-to=type=gha .']) {
        expect(checkWorkflowContent('release.yml', tagged(on, step)), on).toEqual([expect.stringContaining('cache-to')]);
      }
    }
    expect(checkWorkflowContent('master.yml', tagged('\n  push:\n    branches: [master]', action))).toEqual([]);
    expect(checkWorkflowContent('release.yml', tagged("\n  push:\n    tags: ['v*']", '- run: echo build'))).toEqual([]);
  });

  it('rejects a cache-to that a pull_request run would write', () => {
    const building = (cacheTo: string) => validWorkflow.replace('      - run: pnpm test\n',
      `      - uses: docker/build-push-action@${SHA}\n        with:\n          cache-to: ${cacheTo}\n`);
    expect(checkWorkflowContent('pr.yml', building("${{ github.ref == 'refs/heads/master' && 'type=gha' || '' }}"))).toEqual([]);
    for (const cacheTo of [
      'type=gha,mode=max,scope=web',
      "${{ github.ref != 'refs/heads/master' && 'type=gha' || '' }}",
      "${{ github.event_name == 'pull_request' && 'type=gha' || '' }}",
    ]) {
      expect(checkWorkflowContent('pr.yml', building(cacheTo)), cacheTo).toEqual([expect.stringContaining('PR run would write a cache')]);
    }
  });

  it('has the CI worker image read a cache the security workflow writes on master', () => {
    const workflow = (name: string) => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
    expect(workflow('ci')).toContain('cache-from: type=gha,scope=security-worker');
    expect(workflow('security')).toContain("format('type=gha,mode=max,scope=security-{0}', matrix.target)");
    expect(workflow('security')).toContain('target: [web, worker]');
    expect(workflow('security')).toMatch(/\n  push:\n    branches: \[master\]\n/);
  });

  it('holds local actions to the pin and cache rules, and refuses a cache write in one', () => {
    const action = `runs:
  using: composite
  steps:
    - uses: actions/setup-node@${SHA} # v7.2.0
      with:
        cache: pnpm
    - run: pnpm install
      shell: bash
`;
    expect(checkActionContent('action.yml', action)).toEqual([]);
    expect(checkActionContent('action.yml', action.replace(`@${SHA}`, '@v7'))).toEqual([expect.stringContaining('is not pinned')]);
    expect(checkActionContent('action.yml', action.replace('        cache: pnpm\n', '        node-version: 26\n')))
      .toEqual([expect.stringContaining('without a cache')]);
    expect(checkActionContent('action.yml', action.replace('pnpm install', 'docker buildx build --cache-to=type=gha .')))
      .toEqual([expect.stringContaining('cache-to')]);

    const root = mkdtempSync(join(tmpdir(), 'workflows-'));
    try {
      mkdirSync(join(root, 'workflows'));
      mkdirSync(join(root, 'actions/setup'), { recursive: true });
      writeFileSync(join(root, 'workflows/ci.yml'), validWorkflow);
      writeFileSync(join(root, 'actions/setup/action.yml'), action.replace(`@${SHA}`, '@v7'));
      expect(checkWorkflowsDir(join(root, 'workflows')))
        .toEqual([expect.stringContaining('.github/actions/setup/action.yml: "actions/setup-node@v7" is not pinned')]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('grants the release CI job the read permissions its reusable workflow needs', () => {
    const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    const testJob = /^  test:\r?\n((?: {4}[^\r\n]+\r?\n)+)/m.exec(release)?.[1] ?? '';
    expect(testJob).toContain('uses: ./.github/workflows/ci.yml');
    for (const scope of ['actions', 'contents', 'pull-requests']) {
      expect(testJob.split(/\r?\n/)).toContain(`      ${scope}: read`);
    }
  });

  it('rejects an if: condition on a job the gate needs, since a skipped job would count as passed', () => {
    const gated = `${validWorkflow}
  ci-result:
    if: always()
    needs: [test, reusable]
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - run: echo ok
`;
    expect(checkWorkflowContent('gate.yml', gated)).toEqual([]);
    for (const condition of ["github.event_name == 'pull_request'", 'always()', '>-\n      false']) {
      const conditional = gated.replace('  test:\n', `  test:\n    if: ${condition}\n`);
      expect(checkWorkflowContent('gate.yml', conditional), condition)
        .toEqual([expect.stringContaining('job "test" has an if: condition')]);
    }
  });

  it('rejects continue-on-error on a job the gate needs, but not on one of its steps', () => {
    const gated = `${validWorkflow}
  ci-result:
    if: always()
    needs: [test, reusable]
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - run: echo ok
`;
    for (const value of ['true', 'false', '${{ matrix.experimental }}']) {
      const tolerated = gated.replace('  test:\n', `  test:\n    continue-on-error: ${value}\n`);
      expect(checkWorkflowContent('gate.yml', tolerated), value)
        .toEqual([expect.stringContaining('job "test" has continue-on-error')]);
    }
    const step = gated.replace('      - run: pnpm test\n', '      - run: pnpm test\n        continue-on-error: true\n');
    expect(checkWorkflowContent('gate.yml', step)).toEqual([]);
  });

  it('reads quoted keys as the plain ones, so quoting cannot slip past a rule', () => {
    const gated = `${validWorkflow}
  ci-result:
    if: always()
    needs: [test, reusable]
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - run: echo ok
`;
    const inJob = (line: string) => gated.replace('  test:\n', `  test:\n    ${line}\n`);
    const extra = '  extra:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 2\n    steps:\n      - run: false\n';
    for (const quote of ['"', "'"]) {
      const q = (key: string) => `${quote}${key}${quote}`;
      for (const [content, problem] of [
        [inJob(`${q('if')}: false`), 'has an if: condition'],
        [inJob(`${q('continue-on-error')}: true`), 'has continue-on-error'],
        [gated + extra.replace('extra:', `${q('extra')}:`), 'does not need job "extra"'],
        [gated.replace('      - run: pnpm test\n', `      - run: pnpm test\n        with:\n          ${q('cache-to')}: type=gha\n`), 'would write a cache'],
        [gated.replace('jobs:', `${q('jobs')}:`).replace('    timeout-minutes: 10\n', ''), 'missing a positive timeout-minutes'],
        [gated.replace('          cache: pnpm\n', '').replace(`- uses: actions/setup-node`, `- ${q('uses')}: actions/setup-node`), 'without a cache'],
        [gated.replace("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", `${q('cancel-in-progress')}: true`), 'cancel-in-progress: true'],
      ] as const) {
        expect(checkWorkflowContent('quoted.yml', content), `${quote} ${problem}`).toEqual([expect.stringContaining(problem)]);
      }
    }
  });

  it('fails the CI result when a needed job failed, was cancelled or was skipped', () => {
    const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const gate = ci.slice(ci.indexOf('\n  ci-result:'));
    expect(gate).toContain('\n    if: always()\n');
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(gate).toContain(`contains(needs.*.result, '${result}')`);
    }
  });

  it('passes on every real workflow file in .github/workflows/', () => {
    const dir = fileURLToPath(new URL('../.github/workflows', import.meta.url));
    expect(checkWorkflowsDir(dir)).toEqual([]);
  });
});
