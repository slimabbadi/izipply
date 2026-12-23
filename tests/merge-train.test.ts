// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_BRANCH_UPDATES, POLL_INTERVAL_MS, REQUIRED_CHECKS, runMergeTrain, TIMEOUT_MS } from '../scripts/merge-train.mjs';

type Check = { name: string; state: string; bucket: string; link: string };
type Pr = {
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft?: boolean;
  mergeable?: string;
  mergeStateStatus?: string;
  headRefOid?: string;
  nextHeadRefOid?: string;
  headPollsBeforeUpdate?: number;
  mergeHeadRefOid?: string;
  autoMerge?: boolean;
  mergeStateStatusAfterMerge?: string;
  mergeableAfterMerge?: string;
  mergeStateStatusAfterUpdate?: string;
  mergeErrors?: string[];
  mergeStateStatusAfterMergeError?: string;
  mergeableAfterMergeError?: string;
  stateAfterMergeError?: Pr['state'];
  checks?: Check[] | ((pr: Pr) => Check[]);
  baseRefName?: string;
  basePollsBeforeMaster?: number;
  stacked?: boolean;
  asyncResults?: ('merged' | 'failed')[];
  mergeStateStatusAfterAsyncFailure?: string;
  /** The branch's commits as [sha, tree], oldest first. */
  commits?: [string, string][];
  crossRepository?: boolean;
  /** Someone pushed to the branch, so GitHub refuses to move it. */
  refRefused?: boolean;
};

const STACK_REFUSAL = 'GraphQL: Pull request is part of a stack and must be merged using the asynchronous merge REST API (mergePullRequest)';

const passingChecks = (): Check[] => REQUIRED_CHECKS.map((name) => ({
  name,
  state: 'SUCCESS',
  bucket: 'pass',
  link: `https://github.com/o/r/actions/runs/1/job/${encodeURIComponent(name)}`,
}));

const pendingChecks = (): Check[] => REQUIRED_CHECKS.map((name) => ({
  name,
  state: 'PENDING',
  bucket: 'pending',
  link: `https://github.com/o/r/actions/runs/1/job/${encodeURIComponent(name)}`,
}));

const failingCheck = (name: string, link: string): Check => ({
  name,
  state: 'FAILURE',
  bucket: 'fail',
  link,
});

const RULESET_CMD = 'repos/{owner}/{repo}/rules/branches/master';

function fakeGh(prs: Record<number, Pr>, rulesetChecks: string[] = REQUIRED_CHECKS, masterTree = 'tree-of-master') {
  const calls: string[][] = [];
  const pendingUpdates = new Map<number, { pendingPolls: number; newHead: string }>();
  const autoMerging = new Set<number>();
  const mergeStatesApplied = new Set<number>();
  const headOf = (pr: Pr, number: number) => pr.headRefOid ?? `head-${number}`;
  const runner = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [command, subcommand, prArg] = args;
    if (command === 'api') {
      if (subcommand === RULESET_CMD) return `${rulesetChecks.join('\n')}\n`;
      if (subcommand === 'repos/{owner}/{repo}/commits/master') return `master-sha ${masterTree}\n`;
      const listed = /^repos\/\{owner\}\/\{repo\}\/pulls\/(\d+)\/commits$/.exec(args[2] ?? '');
      if (listed) return (prs[Number(listed[1])]?.commits ?? []).map(([sha, tree]) => `${sha} ${tree}\n`).join('');
      if (args[3] === 'repos/{owner}/{repo}/git/commits') return JSON.stringify({ sha: 'merged-head' });
      const ref = /\/git\/refs\/heads\/feature\/(\d+)$/.exec(args[3] ?? '');
      const moved = ref ? prs[Number(ref[1])] : undefined;
      if (moved) {
        if (moved.refRefused) throw new Error('Update is not a fast forward');
        moved.headRefOid = 'merged-head';
        moved.mergeable = 'MERGEABLE';
        moved.mergeStateStatus = 'CLEAN';
        return '';
      }
      const path = args.find((arg) => arg.includes('/merge-async')) ?? '';
      const match = /^repos\/\{owner\}\/\{repo\}\/pulls\/(\d+)\/merge-async(?:\/(.+))?$/.exec(path);
      const target = match ? prs[Number(match[1])] : undefined;
      if (!match || !target) throw new Error(`Unexpected gh api command: ${args.join(' ')}`);
      if (!match[2]) {
        expect(args.slice(0, 3)).toEqual(['api', '-X', 'PUT']);
        expect(args).toContain('merge_method=squash');
        return JSON.stringify({ status: 'pending', details: { message: 'Merge request enqueued.', uuid: `uuid-${match[1]}` } });
      }
      const result = target.asyncResults?.shift() ?? 'merged';
      if (result === 'merged') {
        target.state = 'MERGED';
        return JSON.stringify({ status: 'merged', details: { message: 'Pull request was merged.' } });
      }
      if (target.mergeStateStatusAfterAsyncFailure !== undefined) {
        target.mergeStateStatus = target.mergeStateStatusAfterAsyncFailure;
      }
      return JSON.stringify({ status: 'failed', details: { message: 'Required status checks have not passed.' } });
    }
    const number = Number(prArg);
    const pr = prs[number];
    if (command !== 'pr' || !pr) throw new Error(`Unexpected gh command: ${args.join(' ')}`);
    if (subcommand === 'view') {
      const fields = args[args.indexOf('--json') + 1];
      if (fields === 'headRefName,isCrossRepository') {
        return JSON.stringify({ headRefName: `feature/${number}`, isCrossRepository: pr.crossRepository ?? false });
      }
      if (fields === 'state') return JSON.stringify({ state: pr.state ?? 'OPEN' });
      if (fields === 'headRefOid') {
        const update = pendingUpdates.get(number);
        if (update) {
          if (update.pendingPolls > 0) {
            update.pendingPolls -= 1;
            return JSON.stringify({ headRefOid: headOf(pr, number) });
          }
          pr.headRefOid = update.newHead;
          pendingUpdates.delete(number);
        }
        return JSON.stringify({ headRefOid: headOf(pr, number) });
      }
      if (
        autoMerging.has(number)
        && (pr.state ?? 'OPEN') === 'OPEN'
        && (pr.mergeable ?? 'MERGEABLE') === 'MERGEABLE'
        && (pr.mergeStateStatus ?? 'CLEAN') === 'CLEAN'
      ) {
        pr.state = 'MERGED';
        autoMerging.delete(number);
      }
      if (pr.baseRefName && pr.baseRefName !== 'master') {
        if ((pr.basePollsBeforeMaster ?? Infinity) > 0) pr.basePollsBeforeMaster = (pr.basePollsBeforeMaster ?? Infinity) - 1;
        else pr.baseRefName = 'master';
      }
      return JSON.stringify({
        state: pr.state ?? 'OPEN',
        isDraft: pr.isDraft ?? false,
        mergeable: pr.mergeable ?? 'MERGEABLE',
        mergeStateStatus: pr.mergeStateStatus ?? 'CLEAN',
        headRefOid: headOf(pr, number),
        baseRefName: pr.baseRefName ?? 'master',
        url: `https://github.com/o/r/pull/${number}`,
      });
    }
    if (subcommand === 'checks') {
      return JSON.stringify(typeof pr.checks === 'function' ? pr.checks(pr) : pr.checks ?? passingChecks());
    }
    if (subcommand === 'update-branch') {
      const oldHead = headOf(pr, number);
      // GitHub clears auto-merge when the branch is updated; the train must re-arm it.
      autoMerging.delete(number);
      pr.mergeStateStatus = pr.mergeStateStatusAfterUpdate ?? 'CLEAN';
      pendingUpdates.set(number, {
        pendingPolls: pr.headPollsBeforeUpdate ?? 0,
        newHead: pr.nextHeadRefOid && pr.nextHeadRefOid !== oldHead
          ? pr.nextHeadRefOid
          : `${oldHead}-updated`,
      });
      return '';
    }
    if (subcommand === 'merge') {
      if (args.includes('--admin')) throw new Error('merge must not use --admin');
      expect(args.slice(3)).toEqual(['--squash', '--auto']);
      if (pr.stacked) throw Object.assign(new Error('Command failed: gh pr merge'), { stderr: STACK_REFUSAL });
      const mergeError = pr.mergeErrors?.shift();
      if (mergeError) {
        if (pr.mergeStateStatusAfterMergeError !== undefined) pr.mergeStateStatus = pr.mergeStateStatusAfterMergeError;
        if (pr.mergeableAfterMergeError !== undefined) pr.mergeable = pr.mergeableAfterMergeError;
        if (pr.stateAfterMergeError !== undefined) pr.state = pr.stateAfterMergeError;
        throw new Error(mergeError);
      }
      pr.mergeHeadRefOid = headOf(pr, number);
      if (!mergeStatesApplied.has(number)) {
        mergeStatesApplied.add(number);
        if (pr.mergeStateStatusAfterMerge !== undefined) pr.mergeStateStatus = pr.mergeStateStatusAfterMerge;
        if (pr.mergeableAfterMerge !== undefined) pr.mergeable = pr.mergeableAfterMerge;
      }
      if (pr.autoMerge) {
        autoMerging.add(number);
      } else {
        pr.state = 'MERGED';
      }
      return '';
    }
    throw new Error(`Unexpected gh command: ${args.join(' ')}`);
  };
  return { runner, calls };
}

const noSleep = async () => {
  throw new Error('Should not wait');
};

describe('merge-train', () => {
  it('merges two ready PRs in order, one at a time, without touching their branches', async () => {
    const { runner, calls } = fakeGh({ 101: {}, 102: {} });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(calls).toEqual([
      ['api', 'repos/{owner}/{repo}/rules/branches/master', '--jq', '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context'],
      ['pr', 'view', '101', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url'],
      ['pr', 'checks', '101', '--json', 'name,state,bucket,link'],
      ['pr', 'merge', '101', '--squash', '--auto'],
      ['pr', 'view', '101', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url'],
      ['pr', 'view', '102', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url'],
      ['pr', 'checks', '102', '--json', 'name,state,bucket,link'],
      ['pr', 'merge', '102', '--squash', '--auto'],
      ['pr', 'view', '102', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url'],
    ]);
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(logs).toContain('#101: merged');
    expect(logs).toContain('#102: merged');
  });

  it('skips a PR that is already merged and merges the next one', async () => {
    const { runner, calls } = fakeGh({ 101: { state: 'MERGED' }, 102: {} });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(logs).toContain('#101: already merged; skipping');
    expect(calls.filter((args) => args[2] === '101')).toEqual([
      ['pr', 'view', '101', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url'],
    ]);
    expect(calls.some((args) => args[2] === '102' && args[1] === 'merge')).toBe(true);
  });

  it('stops the train on a failing CI result and leaves later PRs untouched', async () => {
    const link = 'https://github.com/o/r/actions/runs/9/job/42';
    const { runner, calls } = fakeGh({
      101: {
        checks: [
          ...passingChecks().filter((check) => check.name !== 'CI result'),
          failingCheck('CI result', link),
        ],
      },
      102: {},
    });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs).toContain(`#101: required check failed: CI result — ${link}`);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
    expect(calls.some((args) => args[2] === '102')).toBe(false);
  });

  it('stops the train on a failing Secret history check and leaves later PRs untouched', async () => {
    const link = 'https://github.com/o/r/actions/runs/9/job/99';
    const { runner, calls } = fakeGh({
      101: {
        checks: [
          ...passingChecks().filter((check) => check.name !== 'Secret history'),
          failingCheck('Secret history', link),
        ],
      },
      102: {},
    });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(REQUIRED_CHECKS).toContain('Secret history');
    expect(code).not.toBe(0);
    expect(logs).toContain(`#101: required check failed: Secret history — ${link}`);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
    expect(calls.some((args) => args[2] === '102')).toBe(false);
  });

  it('updates a stale branch before polling and then merges it', async () => {
    let polls = 0;
    const { runner, calls } = fakeGh({
      101: {
        mergeStateStatus: 'BEHIND',
        checks: () => (polls++ === 0 ? pendingChecks() : passingChecks()),
      },
    });
    const sleeps: number[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: () => {},
      sleep: async (ms) => { sleeps.push(ms); },
    });
    expect(code).toBe(0);
    const updateIndex = calls.findIndex((args) => args[1] === 'update-branch');
    const firstChecksIndex = calls.findIndex((args) => args[1] === 'checks');
    const mergeIndex = calls.findIndex((args) => args[1] === 'merge');
    expect(updateIndex).toBeGreaterThan(-1);
    expect(updateIndex).toBeLessThan(firstChecksIndex);
    expect(firstChecksIndex).toBeLessThan(mergeIndex);
    expect(calls[updateIndex]).toEqual(['pr', 'update-branch', '101']);
    expect(calls.filter((args) => args[1] === 'checks')).toHaveLength(2);
    expect(sleeps).toEqual([POLL_INTERVAL_MS]);
  });

  it('waits for the updated head before trusting check results after update-branch', async () => {
    let newHeadCheckPolls = 0;
    const pr: Pr = {
      mergeStateStatus: 'BEHIND',
      headRefOid: 'old-head',
      nextHeadRefOid: 'new-head',
      headPollsBeforeUpdate: 2,
      checks: (current) => {
        if (current.headRefOid !== 'new-head') return passingChecks();
        newHeadCheckPolls += 1;
        return newHeadCheckPolls === 1 ? pendingChecks() : passingChecks();
      },
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const sleeps: number[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: () => {},
      sleep: async (ms) => { sleeps.push(ms); },
    });
    expect(code).toBe(0);
    expect(pr.mergeHeadRefOid).toBe('new-head');
    expect(newHeadCheckPolls).toBe(2);
    const lastHeadPollIndex = calls.findLastIndex((args) => args[1] === 'view' && args[4] === 'headRefOid');
    const firstChecksIndex = calls.findIndex((args) => args[1] === 'checks');
    const mergeIndex = calls.findIndex((args) => args[1] === 'merge');
    expect(calls.filter((args) => args[1] === 'view' && args[4] === 'headRefOid')).toHaveLength(3);
    expect(firstChecksIndex).toBeGreaterThan(lastHeadPollIndex);
    expect(mergeIndex).toBeGreaterThan(firstChecksIndex);
    expect(sleeps).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it('recovers when a CLEAN PR flips to BEHIND while waiting for auto-merge', async () => {
    let newHeadCheckPolls = 0;
    const checkedHeads: string[] = [];
    const pr: Pr = {
      autoMerge: true,
      mergeStateStatus: 'CLEAN',
      mergeStateStatusAfterMerge: 'BEHIND',
      headRefOid: 'old-head',
      nextHeadRefOid: 'new-head',
      headPollsBeforeUpdate: 1,
      checks: (current) => {
        checkedHeads.push(current.headRefOid ?? '');
        if (current.headRefOid === 'old-head') return passingChecks();
        newHeadCheckPolls += 1;
        return newHeadCheckPolls === 1 ? pendingChecks() : passingChecks();
      },
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const sleeps: number[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: async (ms) => { sleeps.push(ms); },
    });
    expect(code).toBe(0);
    expect(pr.state).toBe('MERGED');
    expect(logs).toContain('#101: merged');
    expect(calls.filter((args) => args[1] === 'merge')).toEqual([
      ['pr', 'merge', '101', '--squash', '--auto'],
      ['pr', 'merge', '101', '--squash', '--auto'],
    ]);
    expect(calls.filter((args) => args[1] === 'update-branch')).toEqual([
      ['pr', 'update-branch', '101'],
    ]);
    expect(checkedHeads).toEqual(['old-head', 'new-head', 'new-head']);
    const mergeCalls = calls
      .map((args, index) => ({ args, index }))
      .filter(({ args }) => args[1] === 'merge');
    const updateIndex = calls.findIndex((args) => args[1] === 'update-branch');
    const headPollIndex = calls.findIndex((args, index) => (
      index > updateIndex && args[1] === 'view' && args.includes('headRefOid')
    ));
    const updatedHeadChecksIndex = calls.findIndex((args, index) => (
      index > updateIndex && args[1] === 'checks'
    ));
    const rearmIndex = mergeCalls[1]!.index;
    const finalViewIndex = calls.findIndex((args, index) => (
      index > rearmIndex && args[1] === 'view' && (args[4]?.includes('headRefOid') ?? false)
    ));
    expect(updateIndex).toBeGreaterThan(mergeCalls[0]!.index);
    expect(headPollIndex).toBeGreaterThan(updateIndex);
    expect(updatedHeadChecksIndex).toBeGreaterThan(headPollIndex);
    expect(rearmIndex).toBeGreaterThan(updatedHeadChecksIndex);
    expect(finalViewIndex).toBeGreaterThan(rearmIndex);
    expect(sleeps).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it('stops when a PR flips to CONFLICTING while waiting for auto-merge', async () => {
    const pr: Pr = {
      autoMerge: true,
      mergeableAfterMerge: 'CONFLICTING',
    };
    const { runner, calls } = fakeGh({ 101: pr, 102: {} });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs.some((line) => line.includes('#101: PR has merge conflicts'))).toBe(true);
    expect(calls.filter((args) => args[1] === 'merge')).toEqual([
      ['pr', 'merge', '101', '--squash', '--auto'],
    ]);
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(calls.some((args) => args[2] === '102')).toBe(false);
  });

  it('stops when a required check fails on the updated head after a BEHIND recovery', async () => {
    const link = 'https://github.com/o/r/actions/runs/9/job/77';
    const pr: Pr = {
      autoMerge: true,
      mergeStateStatus: 'CLEAN',
      mergeStateStatusAfterMerge: 'BEHIND',
      headRefOid: 'old-head',
      nextHeadRefOid: 'new-head',
      checks: (current) => {
        if (current.headRefOid === 'old-head') return passingChecks();
        return [
          ...passingChecks().filter((check) => check.name !== 'CI result'),
          failingCheck('CI result', link),
        ];
      },
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs).toContain(`#101: required check failed: CI result — ${link}`);
    expect(pr.state).not.toBe('MERGED');
    expect(calls.filter((args) => args[1] === 'update-branch')).toHaveLength(1);
    expect(calls.filter((args) => args[1] === 'merge')).toHaveLength(1);
    expect(logs).not.toContain('#101: merged');
  });

  it('stops after the bounded branch updates when a PR keeps falling behind', async () => {
    const pr: Pr = {
      autoMerge: true,
      mergeStateStatus: 'CLEAN',
      mergeStateStatusAfterMerge: 'BEHIND',
      mergeStateStatusAfterUpdate: 'BEHIND',
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(calls.filter((args) => args[1] === 'update-branch')).toHaveLength(MAX_BRANCH_UPDATES);
    const mergeCalls = calls.filter((args) => args[1] === 'merge');
    expect(mergeCalls).toHaveLength(MAX_BRANCH_UPDATES + 1);
    expect(mergeCalls.every((args) => args.join(' ') === 'pr merge 101 --squash --auto')).toBe(true);
    expect(logs).toContain(
      `#101: branch still behind master after ${MAX_BRANCH_UPDATES} updates; stopping train`,
    );
    expect(logs).not.toContain('#101: merged');
  });

  it('recovers a merge CLI error when the PR is now BEHIND, checks the updated head and re-arms auto-merge', async () => {
    const checkedHeads: string[] = [];
    const pr: Pr = {
      autoMerge: true,
      mergeStateStatus: 'CLEAN',
      headRefOid: 'old-head',
      nextHeadRefOid: 'new-head',
      mergeErrors: ['GraphQL: Pull request is behind the base branch'],
      mergeStateStatusAfterMergeError: 'BEHIND',
      checks: (current) => {
        checkedHeads.push(current.headRefOid ?? '');
        return passingChecks();
      },
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(pr.state).toBe('MERGED');
    expect(logs).toContain('#101: merged');
    expect(checkedHeads).toEqual(['old-head', 'new-head']);
    expect(calls.filter((args) => args[1] === 'update-branch')).toEqual([
      ['pr', 'update-branch', '101'],
    ]);
    const mergeCalls = calls
      .map((args, index) => ({ args, index }))
      .filter(({ args }) => args[1] === 'merge');
    expect(mergeCalls.map(({ args }) => args)).toEqual([
      ['pr', 'merge', '101', '--squash', '--auto'],
      ['pr', 'merge', '101', '--squash', '--auto'],
    ]);
    const updateIndex = calls.findIndex((args) => args[1] === 'update-branch');
    const headPollIndex = calls.findIndex((args, index) => (
      index > mergeCalls[0]!.index && args[1] === 'view' && args.includes('headRefOid')
    ));
    const updatedHeadChecksIndex = calls.findIndex((args, index) => (
      index > headPollIndex && args[1] === 'checks'
    ));
    expect(updateIndex).toBeGreaterThan(mergeCalls[0]!.index);
    expect(headPollIndex).toBeGreaterThan(updateIndex);
    expect(updatedHeadChecksIndex).toBeGreaterThan(headPollIndex);
    expect(mergeCalls[1]!.index).toBeGreaterThan(updatedHeadChecksIndex);
  });

  it('treats a merge CLI error as success only when the PR is now MERGED', async () => {
    const pr: Pr = {
      mergeErrors: ['GraphQL: Pull request is already merged'],
      stateAfterMergeError: 'MERGED',
    };
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(logs).toContain('#101: merged');
    expect(calls.filter((args) => args[1] === 'merge')).toHaveLength(1);
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(calls.filter((args) => args[1] === 'checks')).toHaveLength(1);
  });

  it('preserves a genuine merge CLI error when the PR is still open and current', async () => {
    const pr: Pr = { mergeErrors: ['GraphQL: merge method is not allowed'] };
    const { runner, calls } = fakeGh({ 101: pr, 102: {} });
    await expect(runMergeTrain([101, 102], {
      runner,
      log: () => {},
      sleep: noSleep,
    })).rejects.toThrow('merge method is not allowed');
    expect(calls.filter((args) => args[1] === 'merge')).toEqual([
      ['pr', 'merge', '101', '--squash', '--auto'],
    ]);
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(calls.some((args) => args[2] === '102')).toBe(false);
  });

  it('times out after the per-PR limit when checks never finish', async () => {
    const { runner, calls } = fakeGh({ 101: { checks: pendingChecks() } });
    const logs: string[] = [];
    let time = 0;
    const sleeps: number[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      now: () => time,
      sleep: async (ms) => {
        sleeps.push(ms);
        time += ms;
      },
      pollIntervalMs: 600,
      timeoutMs: 1000,
    });
    expect(code).not.toBe(0);
    expect(logs.some((line) => line.includes('#101: timed out after'))).toBe(true);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
    expect(sleeps).toEqual([600, 600]);
  });

  it('uses a 20 s poll interval and a 30 min timeout per PR', () => {
    expect(POLL_INTERVAL_MS).toBe(20_000);
    expect(TIMEOUT_MS).toBe(30 * 60_000);
  });

  it.each([
    ['closed', { state: 'CLOSED' as const }, 'PR is closed'],
    ['a draft', { isDraft: true }, 'PR is a draft'],
    ['conflicting', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, 'PR has merge conflicts'],
  ])('stops without merging when a PR is %s', async (_name, pr, message) => {
    const { runner, calls } = fakeGh({ 101: pr });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs.some((line) => line.includes(`#101: ${message}`))).toBe(true);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
  });

  describe('a PR whose parent was just squashed', () => {
    const child = (fields: Pr = {}): Pr => ({
      mergeable: 'CONFLICTING',
      mergeStateStatus: 'DIRTY',
      headRefOid: 'child-2',
      commits: [['parent-1', 'tree-early'], ['parent-2', 'tree-of-master'], ['child-1', 'tree-mid'], ['child-2', 'tree-child']],
      ...fields,
    });
    const run = async (prs: Record<number, Pr>, options = {}, masterTree?: string) => {
      const { runner, calls } = fakeGh(prs, REQUIRED_CHECKS, masterTree);
      const logs: string[] = [];
      const code = await runMergeTrain(Object.keys(prs).map(Number), { runner, log: (line) => logs.push(line), sleep: noSleep, ...options });
      return { code, calls, logs, writes: calls.filter((args) => args.includes('POST') || args.includes('PATCH') || args[1] === 'merge') };
    };
    const merge = [
      ['api', '-X', 'POST', 'repos/{owner}/{repo}/git/commits',
        '-f', 'message=Merge master after its squashed parent (same files as parent-2)',
        '-f', 'tree=tree-child', '-f', 'parents[]=child-2', '-f', 'parents[]=master-sha'],
      ['api', '-X', 'PATCH', 'repos/{owner}/{repo}/git/refs/heads/feature/102', '-f', 'sha=merged-head'],
    ];

    it('records the merge with the child\'s own files, waits for checks on it and merges', async () => {
      const pr = child();
      const { code, calls, writes, logs } = await run({ 101: { state: 'MERGED' }, 102: pr });
      expect(logs).toContain('#102: merged');
      expect(code).toBe(0);
      expect(writes).toEqual([...merge, ['pr', 'merge', '102', '--squash', '--auto']]);
      expect(pr.mergeHeadRefOid).toBe('merged-head');
      const moved = calls.findIndex((args) => args.includes('PATCH'));
      expect(calls.findIndex((args) => args[1] === 'checks')).toBeGreaterThan(moved);
    });

    it('does the same when GitHub only finds the conflict while the merge is armed', async () => {
      const { code, writes } = await run({
        102: child({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', autoMerge: true, mergeableAfterMerge: 'CONFLICTING' }),
      });
      expect(code).toBe(0);
      const arm = ['pr', 'merge', '102', '--squash', '--auto'];
      expect(writes).toEqual([arm, ...merge, arm]);
    });

    // GitHub works out conflicts in the background, so a PR can look clean until the merge itself is refused.
    it('does the same when the merge command is refused because of the conflict', async () => {
      const { code, writes } = await run({
        102: child({
          mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN',
          mergeErrors: ['Pull request is not mergeable'], mergeableAfterMergeError: 'CONFLICTING', mergeStateStatusAfterMergeError: 'DIRTY',
        }),
      });
      expect(code).toBe(0);
      const arm = ['pr', 'merge', '102', '--squash', '--auto'];
      expect(writes).toEqual([arm, ...merge, arm]);
    });

    it('does the same when the async merge of a stacked PR fails on the conflict', async () => {
      const { code, writes, logs } = await run({
        102: child({
          mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', stacked: true,
          asyncResults: ['failed', 'merged'], mergeStateStatusAfterAsyncFailure: 'DIRTY',
        }),
      });
      expect(logs).toContain('#102: merged');
      expect(code).toBe(0);
      expect(writes.filter((args) => args[1] !== 'merge')).toEqual(merge);
    });

    it('stops when a refused merge conflicts with something else', async () => {
      const { code, writes } = await run({
        102: child({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', mergeErrors: ['Pull request is not mergeable'], mergeStateStatusAfterMergeError: 'DIRTY' }),
      }, {}, 'tree-with-another-change');
      expect(code).toBe(1);
      expect(writes).toEqual([['pr', 'merge', '102', '--squash', '--auto']]);
    });

    it('never merges when a check fails on the recorded merge', async () => {
      const { code, writes } = await run({ 102: child({ checks: [failingCheck('CI result', 'https://example.com/ci')] }) });
      expect(code).toBe(1);
      expect(writes).toEqual(merge);
    });

    it.each([
      ['master holds anything the child was not built on', child(), {}, 'tree-with-another-change'],
      ['only the child\'s newest commit has master\'s files', child({ commits: [['child-2', 'tree-of-master']] }), {}, undefined],
      ['the listed commits do not include the head', child({ headRefOid: 'pushed-later' }), {}, undefined],
      ['the branch lives in a fork', child({ crossRepository: true }), {}, undefined],
      ['it is a dry run', child(), { dryRun: true }, undefined],
    ])('stops and changes nothing when %s', async (_, pr, options, masterTree) => {
      const { code, writes, logs } = await run({ 102: pr }, options, masterTree);
      expect(code).toBe(1);
      expect(writes).toEqual([]);
      expect(logs).toContain('#102: PR has merge conflicts; stopping train');
    });

    it('never forces the branch when someone pushed to it meanwhile', async () => {
      await expect(run({ 102: child({ refRefused: true }) })).rejects.toThrow('not a fast forward');
    });
  });

  it('prints the plan and performs no writes with --dry-run', async () => {
    const { runner, calls } = fakeGh({ 101: { mergeStateStatus: 'BEHIND' }, 102: {} });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      dryRun: true,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(calls.every((args) => args[0] === 'api' || args[1] === 'view')).toBe(true);
    expect(logs).toContain(`Ruleset required checks match REQUIRED_CHECKS: ${REQUIRED_CHECKS.join(', ')}`);
    expect(logs).toContain('#101: dry run — would update branch from master');
    expect(logs).toContain('#101: dry run — would merge with squash and wait for MERGED');
    expect(logs).toContain('#102: dry run — branch is up to date with master');
  });

  it('stops before touching any PR when the ruleset requires an extra check', async () => {
    const { runner, calls } = fakeGh(
      { 101: { mergeStateStatus: 'BEHIND' } },
      [...REQUIRED_CHECKS, 'New guard'],
    );
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs.some((line) => line.includes('New guard'))).toBe(true);
    expect(calls[0]?.[0]).toBe('api');
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
  });

  it('stops before touching any PR when the ruleset requires one check fewer', async () => {
    const missingFromRuleset = REQUIRED_CHECKS[REQUIRED_CHECKS.length - 1]!;
    const { runner, calls } = fakeGh(
      { 101: { mergeStateStatus: 'BEHIND' } },
      REQUIRED_CHECKS.slice(0, -1),
    );
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).not.toBe(0);
    expect(logs.some((line) => line.includes(missingFromRuleset))).toBe(true);
    expect(calls[0]?.[0]).toBe('api');
    expect(calls.some((args) => args[1] === 'update-branch')).toBe(false);
    expect(calls.some((args) => args[1] === 'merge')).toBe(false);
  });

  it('waits for a stacked PR to move onto master, then merges it async at the head its checks passed on', async () => {
    const { runner, calls } = fakeGh({
      101: { baseRefName: 'feature/parent', basePollsBeforeMaster: 1, stacked: true, headRefOid: 'abc123' },
    });
    const logs: string[] = [];
    const sleeps: number[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: async (ms) => { sleeps.push(ms); },
    });
    expect(code).toBe(0);
    const firstWrite = calls.findIndex((args) => args[1] === 'merge' || args.includes('PUT'));
    const baseReady = calls.findIndex((args, index) => index > 1 && args[1] === 'view');
    expect(baseReady).toBeGreaterThan(0);
    expect(baseReady).toBeLessThan(firstWrite);
    expect(calls).toContainEqual([
      'api', '-X', 'PUT', 'repos/{owner}/{repo}/pulls/101/merge-async', '-f', 'merge_method=squash', '-f', 'sha=abc123',
    ]);
    expect(calls).toContainEqual(['api', 'repos/{owner}/{repo}/pulls/101/merge-async/uuid-101']);
    expect(sleeps).toEqual([POLL_INTERVAL_MS]);
    expect(logs).toContain('#101: base is feature/parent; waiting for GitHub to move it onto master');
    expect(logs).toContain('#101: merged');
  });

  it('never merges a PR whose base never becomes master', async () => {
    const { runner, calls } = fakeGh({ 101: { baseRefName: 'feature/parent', stacked: true } });
    const logs: string[] = [];
    let time = 0;
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      now: () => time,
      sleep: async (ms) => { time += ms; },
      pollIntervalMs: 600,
      timeoutMs: 1000,
    });
    expect(code).not.toBe(0);
    expect(logs).toContain('#101: base is still feature/parent after 1000 ms; stopping train');
    expect(calls.some((args) => args[1] === 'merge' || args.includes('PUT') || args[1] === 'update-branch')).toBe(false);
  });

  it('updates a stacked PR that fell behind during an async merge and merges the updated head', async () => {
    const { runner, calls } = fakeGh({
      101: {
        stacked: true,
        headRefOid: 'old',
        nextHeadRefOid: 'new',
        asyncResults: ['failed', 'merged'],
        mergeStateStatusAfterAsyncFailure: 'BEHIND',
      },
    });
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: async () => {},
    });
    expect(code).toBe(0);
    const shas = calls.filter((args) => args.includes('PUT')).map((args) => args.at(-1));
    expect(shas).toEqual(['sha=old', 'sha=new']);
    const update = calls.findIndex((args) => args[1] === 'update-branch');
    const recheck = calls.findIndex((args, index) => index > update && args[1] === 'checks');
    const secondPut = calls.findLastIndex((args) => args.includes('PUT'));
    expect(update).toBeGreaterThan(0);
    expect(recheck).toBeGreaterThan(update);
    expect(secondPut).toBeGreaterThan(recheck);
    expect(logs).toContain('#101: merged');
  });

  it('stops with GitHub\'s reason when an async merge fails on a current branch', async () => {
    const { runner, calls } = fakeGh({ 101: { stacked: true, asyncResults: ['failed'] }, 102: {} });
    const logs: string[] = [];
    const code = await runMergeTrain([101, 102], {
      runner,
      log: (line) => logs.push(line),
      sleep: async () => {},
    });
    expect(code).not.toBe(0);
    expect(logs).toContain('#101: async merge failed: Required status checks have not passed.; stopping train');
    expect(calls.some((args) => args[2] === '102')).toBe(false);
    expect(calls.filter((args) => args.includes('PUT'))).toHaveLength(1);
  });

  it('accepts the same required checks in a different order', async () => {
    const { runner, calls } = fakeGh({ 101: {} }, [...REQUIRED_CHECKS].reverse());
    const logs: string[] = [];
    const code = await runMergeTrain([101], {
      runner,
      log: (line) => logs.push(line),
      sleep: noSleep,
    });
    expect(code).toBe(0);
    expect(logs).toContain(`#101: merged`);
    expect(calls.some((args) => args[1] === 'merge')).toBe(true);
  });
});
