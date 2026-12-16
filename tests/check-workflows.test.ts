// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorkflowContent, checkWorkflowsDir } from '../scripts/check-workflows.mjs';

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
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v5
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

  it("allows push to master and wip/** only alongside pull_request, and rejects other branches", () => {
    const wipPush = validWorkflow.replace('branches: [master]', "branches: [master, 'wip/**']");
    expect(checkWorkflowContent('wip.yml', wipPush)).toEqual([]);

    const blockWipPush = validWorkflow.replace(
      '    branches: [master]',
      "    branches:\n      - master\n      - 'wip/**'",
    );
    expect(checkWorkflowContent('block-wip.yml', blockWipPush)).toEqual([]);

    const featureWildcard = validWorkflow.replace('branches: [master]', "branches: [master, 'feature/**']");
    expect(checkWorkflowContent('feature-wildcard.yml', featureWildcard)).toEqual([
      expect.stringContaining('runs CI twice per PR commit'),
    ]);

    const featureExact = validWorkflow.replace('branches: [master]', 'branches: [master, feature]');
    expect(checkWorkflowContent('feature.yml', featureExact)).toEqual([
      expect.stringContaining('runs CI twice per PR commit'),
    ]);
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

  it('grants the release CI job the read permissions its reusable workflow needs', () => {
    const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    const testJob = /^  test:\r?\n((?: {4}[^\r\n]+\r?\n)+)/m.exec(release)?.[1] ?? '';
    expect(testJob).toContain('uses: ./.github/workflows/ci.yml');
    for (const scope of ['actions', 'contents', 'pull-requests']) {
      expect(testJob.split(/\r?\n/)).toContain(`      ${scope}: read`);
    }
  });

  it('passes on every real workflow file in .github/workflows/', () => {
    const dir = fileURLToPath(new URL('../.github/workflows', import.meta.url));
    expect(checkWorkflowsDir(dir)).toEqual([]);
  });
});
