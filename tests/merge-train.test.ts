// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { POLL_INTERVAL_MS, REQUIRED_CHECKS, runMergeTrain, TIMEOUT_MS } from '../scripts/merge-train.mjs';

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
  checks?: Check[] | ((pr: Pr) => Check[]);
};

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

function fakeGh(prs: Record<number, Pr>, rulesetChecks: string[] = REQUIRED_CHECKS) {
  const calls: string[][] = [];
  const pendingUpdates = new Map<number, { pendingPolls: number; newHead: string }>();
  const headOf = (pr: Pr, number: number) => pr.headRefOid ?? `head-${number}`;
  const runner = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [command, subcommand, prArg] = args;
    if (command === 'api') {
      if (subcommand !== RULESET_CMD) throw new Error(`Unexpected gh api command: ${args.join(' ')}`);
      return `${rulesetChecks.join('\n')}\n`;
    }
    const number = Number(prArg);
    const pr = prs[number];
    if (command !== 'pr' || !pr) throw new Error(`Unexpected gh command: ${args.join(' ')}`);
    if (subcommand === 'view') {
      const fields = args[args.indexOf('--json') + 1];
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
      return JSON.stringify({
        state: pr.state ?? 'OPEN',
        isDraft: pr.isDraft ?? false,
        mergeable: pr.mergeable ?? 'MERGEABLE',
        mergeStateStatus: pr.mergeStateStatus ?? 'CLEAN',
        headRefOid: headOf(pr, number),
        url: `https://github.com/o/r/pull/${number}`,
      });
    }
    if (subcommand === 'checks') {
      return JSON.stringify(typeof pr.checks === 'function' ? pr.checks(pr) : pr.checks ?? passingChecks());
    }
    if (subcommand === 'update-branch') {
      const oldHead = headOf(pr, number);
      pr.mergeStateStatus = 'CLEAN';
      pendingUpdates.set(number, {
        pendingPolls: pr.headPollsBeforeUpdate ?? 0,
        newHead: pr.nextHeadRefOid ?? `${oldHead}-updated`,
      });
      return '';
    }
    if (subcommand === 'merge') {
      if (args.includes('--admin')) throw new Error('merge must not use --admin');
      expect(args.slice(3)).toEqual(['--squash', '--auto']);
      pr.mergeHeadRefOid = headOf(pr, number);
      pr.state = 'MERGED';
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
      ['pr', 'view', '101', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,url'],
      ['pr', 'checks', '101', '--json', 'name,state,bucket,link'],
      ['pr', 'merge', '101', '--squash', '--auto'],
      ['pr', 'view', '101', '--json', 'state'],
      ['pr', 'view', '102', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,url'],
      ['pr', 'checks', '102', '--json', 'name,state,bucket,link'],
      ['pr', 'merge', '102', '--squash', '--auto'],
      ['pr', 'view', '102', '--json', 'state'],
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
      ['pr', 'view', '101', '--json', 'state,isDraft,mergeable,mergeStateStatus,headRefOid,url'],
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
