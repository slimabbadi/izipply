// Merges ready pull requests one at a time under the master ruleset, which requires an up-to-date branch plus the
// "CI result" check, the three PR-guard checks and "Secret history". There is no merge queue, so each PR is updated,
// waited on and merged before the next one starts. Stacked PRs merge in the order given: each waits until GitHub has
// moved its base onto master, and merges through the async merge API that GitHub requires for stacks. Squashing a parent
// makes its child conflict with its own commits; that conflict alone is resolved here (see mergeSquashedParent). Usage: node scripts/merge-train.mjs [--dry-run] <PR> [<PR> ...]
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const REQUIRED_CHECKS = [
  'CI result',
  'Sync boundary, migrations and guard changes',
  'Read the issues the description names',
  'Closing keywords match the criteria',
  'Secret history',
];
export const POLL_INTERVAL_MS = 20_000;
export const TIMEOUT_MS = 30 * 60_000;
export const MAX_BRANCH_UPDATES = 3;

const PR_VIEW_FIELDS = 'state,isDraft,mergeable,mergeStateStatus,headRefOid,baseRefName,url';
const BASE_BRANCH = 'master';
const STACK_MERGE_REFUSAL = /asynchronous merge REST API/i;
const CHECKS_VIEW_FIELDS = 'name,state,bucket,link';
const RULESET_CHECKS_JQ = '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context';
const COMMIT_JQ = '.sha + " " + .commit.tree.sha';
const PENDING_STATES = new Set(['PENDING', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED']);
const FAILED_STATES = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

function defaultRunner(args) {
  return execFileAsync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .then(({ stdout }) => stdout);
}

async function viewPr(runner, pr) {
  const output = await runner(['pr', 'view', String(pr), '--json', PR_VIEW_FIELDS]);
  return JSON.parse(output);
}

async function readRulesetChecks(runner) {
  const output = await runner([
    'api',
    'repos/{owner}/{repo}/rules/branches/master',
    '--jq',
    RULESET_CHECKS_JQ,
  ]);
  return output.split('\n').map((line) => line.trim()).filter(Boolean);
}

function checkListProblems(rulesetChecks) {
  const ruleset = new Set(rulesetChecks);
  const script = new Set(REQUIRED_CHECKS);
  const missing = [...ruleset].filter((name) => !script.has(name)).sort();
  const extra = [...script].filter((name) => !ruleset.has(name)).sort();
  return { missing, extra };
}

async function readChecks(runner, pr) {
  let output;
  try {
    output = await runner(['pr', 'checks', String(pr), '--json', CHECKS_VIEW_FIELDS]);
  } catch (error) {
    // `gh pr checks` exits non-zero while checks are pending or failing, but still prints the JSON list.
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    if (stdout.startsWith('[')) output = stdout;
    else if (/no checks reported/i.test(`${error?.stderr ?? ''}${error?.message ?? ''}`)) return [];
    else throw error;
  }
  const parsed = JSON.parse(output);
  return Array.isArray(parsed) ? parsed : [];
}

function checkFailed(check) {
  return check.bucket === 'fail' || check.bucket === 'cancel' || FAILED_STATES.has(check.state);
}

function checkFinished(check) {
  return check.bucket !== 'pending' && !PENDING_STATES.has(check.state);
}

function inspectChecks(checks) {
  const failed = [];
  const pending = [];
  for (const name of REQUIRED_CHECKS) {
    const matching = checks.filter((check) => check.name === name);
    if (!matching.length) {
      pending.push(name);
      continue;
    }
    const failure = matching.find((check) => checkFailed(check));
    if (failure) {
      failed.push(failure);
      continue;
    }
    if (!matching.every((check) => checkFinished(check))) pending.push(name);
  }
  return { failed, pending };
}

function timeoutLabel(timeoutMs) {
  if (timeoutMs >= 60_000 && timeoutMs % 60_000 === 0) return `${timeoutMs / 60_000} min`;
  return `${timeoutMs} ms`;
}

async function waitForChecks(pr, { runner, log, sleep, now, pollIntervalMs, timeoutMs }) {
  log(`#${pr}: waiting for checks: ${REQUIRED_CHECKS.join(', ')}`);
  const deadline = now() + timeoutMs;
  for (;;) {
    const { failed, pending } = inspectChecks(await readChecks(runner, pr));
    if (failed.length) {
      for (const check of failed) {
        log(`#${pr}: required check failed: ${check.name}${check.link ? ` — ${check.link}` : ''}`);
      }
      return false;
    }
    if (!pending.length) {
      log(`#${pr}: required checks passed`);
      return true;
    }
    if (now() >= deadline) {
      log(`#${pr}: timed out after ${timeoutLabel(timeoutMs)} waiting for: ${pending.join(', ')}`);
      return false;
    }
    await sleep(pollIntervalMs);
  }
}

async function waitForNewHead(pr, oldHead, { runner, log, sleep, now, pollIntervalMs, timeoutMs }) {
  log(`#${pr}: waiting for branch update to register`);
  const deadline = now() + timeoutMs;
  for (;;) {
    const { headRefOid } = JSON.parse(await runner(['pr', 'view', String(pr), '--json', 'headRefOid']));
    if (headRefOid !== oldHead) return headRefOid;
    if (now() >= deadline) {
      log(`#${pr}: timed out after ${timeoutLabel(timeoutMs)} waiting for head to update`);
      return null;
    }
    await sleep(pollIntervalMs);
  }
}

async function waitForMasterBase(pr, info, { runner, log, sleep, now, pollIntervalMs, timeoutMs }) {
  if (info.baseRefName === BASE_BRANCH) return info;
  log(`#${pr}: base is ${info.baseRefName}; waiting for GitHub to move it onto ${BASE_BRANCH}`);
  const deadline = now() + timeoutMs;
  for (;;) {
    if (now() >= deadline) {
      log(`#${pr}: base is still ${info.baseRefName} after ${timeoutLabel(timeoutMs)}; stopping train`);
      return null;
    }
    await sleep(pollIntervalMs);
    info = await viewPr(runner, pr);
    if (info.baseRefName === BASE_BRANCH) return info;
  }
}

const conflicting = (info) => info.mergeable === 'CONFLICTING' || info.mergeStateStatus === 'DIRTY';

function errorText(error) {
  return `${error?.stderr ?? ''}${error?.message ?? ''}`;
}

// GitHub refuses `gh pr merge` for a PR in a stack; the async endpoint merges it, pinned to the head that passed.
async function mergeAsync(pr, head, { runner, sleep, now, pollIntervalMs, timeoutMs }) {
  const path = `repos/{owner}/{repo}/pulls/${pr}/merge-async`;
  const request = JSON.parse(await runner(['api', '-X', 'PUT', path, '-f', 'merge_method=squash', '-f', `sha=${head}`]));
  const uuid = request?.details?.uuid;
  if (!uuid) return { status: 'failed', message: JSON.stringify(request) };
  const deadline = now() + timeoutMs;
  for (;;) {
    const result = JSON.parse(await runner(['api', `${path}/${uuid}`]));
    if (result.status === 'merged') return { status: 'merged' };
    if (result.status === 'failed') return { status: 'failed', message: result.details?.message ?? JSON.stringify(result) };
    if (now() >= deadline) return { status: 'timeout' };
    await sleep(pollIntervalMs);
  }
}

function parseCommits(output) {
  return output.split('\n').map((line) => line.trim().split(' ')).filter(([sha, tree]) => sha && tree)
    .map(([sha, tree]) => ({ sha, tree }));
}

/**
 * A child PR still carries its parent's commits, so once the parent is squashed git sees the same lines added twice.
 * When master's files equal, byte for byte, the files at a commit the child was built on, the child already holds all
 * of master and its own files are the merge result. Records that merge and returns the new head. Returns null and
 * changes nothing in every other case: that conflict is real and needs a person.
 */
async function mergeSquashedParent(pr, head, { runner, log }) {
  const { headRefName, isCrossRepository } = JSON.parse(
    await runner(['pr', 'view', String(pr), '--json', 'headRefName,isCrossRepository']),
  );
  if (isCrossRepository) return null;
  const [master] = parseCommits(await runner(['api', `repos/{owner}/{repo}/commits/${BASE_BRANCH}`, '--jq', COMMIT_JQ]));
  const commits = parseCommits(await runner(['api', '--paginate', `repos/{owner}/{repo}/pulls/${pr}/commits`, '--jq', `.[] | ${COMMIT_JQ}`]));
  const tip = commits.find((commit) => commit.sha === head);
  const parent = master && commits.find((commit) => commit.sha !== head && commit.tree === master.tree);
  if (!tip || !parent) return null;
  log(`#${pr}: conflicts only with its own squashed parent: master has exactly the files of ${parent.sha}; recording the merge`);
  const merged = JSON.parse(await runner([
    'api', '-X', 'POST', 'repos/{owner}/{repo}/git/commits',
    '-f', `message=Merge master after its squashed parent (same files as ${parent.sha.slice(0, 8)})`,
    '-f', `tree=${tip.tree}`, '-f', `parents[]=${head}`, '-f', `parents[]=${master.sha}`,
  ]));
  // Not forced: GitHub refuses it if someone pushed to the branch meanwhile.
  await runner(['api', '-X', 'PATCH', `repos/{owner}/{repo}/git/refs/heads/${headRefName}`, '-f', `sha=${merged.sha}`]);
  return merged.sha;
}

async function waitForMerged(pr, { runner, sleep, now, pollIntervalMs, timeoutMs }) {
  const deadline = now() + timeoutMs;
  for (;;) {
    const info = await viewPr(runner, pr);
    if (info.state === 'MERGED') return { status: 'merged' };
    if (info.state === 'CLOSED') return { status: 'closed' };
    if (conflicting(info)) {
      return { status: 'conflicting', headRefOid: info.headRefOid };
    }
    if (info.mergeStateStatus === 'BEHIND') {
      return { status: 'behind', headRefOid: info.headRefOid };
    }
    if (now() >= deadline) return { status: 'timeout' };
    await sleep(pollIntervalMs);
  }
}

export async function runMergeTrain(prNumbers, options = {}) {
  const {
    runner = defaultRunner,
    log = (line) => console.log(line),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
    pollIntervalMs = POLL_INTERVAL_MS,
    timeoutMs = TIMEOUT_MS,
    maxBranchUpdates = MAX_BRANCH_UPDATES,
    dryRun = false,
  } = options;
  const poll = { runner, log, sleep, now, pollIntervalMs, timeoutMs };

  const { missing, extra } = checkListProblems(await readRulesetChecks(runner));
  if (missing.length || extra.length) {
    log('Required status checks in the master ruleset differ from REQUIRED_CHECKS; stopping before touching any PR');
    if (missing.length) log(`  required by the ruleset but missing in REQUIRED_CHECKS: ${missing.join(', ')}`);
    if (extra.length) log(`  extra in REQUIRED_CHECKS but not required by the ruleset: ${extra.join(', ')}`);
    return 1;
  }
  log(`Ruleset required checks match REQUIRED_CHECKS: ${REQUIRED_CHECKS.join(', ')}`);

  for (const pr of prNumbers) {
    let info = await viewPr(runner, pr);
    if (info.state === 'MERGED') {
      log(`#${pr}: already merged; skipping`);
      continue;
    }
    if (info.state === 'CLOSED') {
      log(`#${pr}: PR is closed; stopping train`);
      return 1;
    }
    if (info.isDraft) {
      log(`#${pr}: PR is a draft; stopping train`);
      return 1;
    }
    if (conflicting(info) && (dryRun || info.baseRefName !== BASE_BRANCH)) {
      log(`#${pr}: PR has merge conflicts; stopping train`);
      return 1;
    }
    if (dryRun) {
      if (info.baseRefName !== BASE_BRANCH) log(`#${pr}: dry run — would wait for base ${info.baseRefName} to become ${BASE_BRANCH}`);
    } else {
      info = await waitForMasterBase(pr, info, poll);
      if (!info) return 1;
    }
    const stale = info.mergeStateStatus === 'BEHIND';
    let branchUpdates = 0;
    let parentMerged = false;
    // At most once per PR: a second conflict is with something else.
    const resolveConflict = async (head) => {
      const newHead = parentMerged ? null : await mergeSquashedParent(pr, head, poll);
      parentMerged = true;
      if (!newHead) {
        log(`#${pr}: PR has merge conflicts; stopping train`);
        return false;
      }
      return !!(await waitForNewHead(pr, head, poll));
    };
    const resolveAndCheck = async (head) => {
      if (!(await resolveConflict(head))) return false;
      if (await waitForChecks(pr, poll)) return true;
      log(`#${pr}: stopping train`);
      return false;
    };
    const updateBranch = async (oldHead) => {
      if (branchUpdates >= maxBranchUpdates) {
        log(`#${pr}: branch still behind master after ${maxBranchUpdates} updates; stopping train`);
        return null;
      }
      branchUpdates += 1;
      log(`#${pr}: updating branch from master`);
      await runner(['pr', 'update-branch', String(pr)]);
      const newHead = await waitForNewHead(pr, oldHead, poll);
      if (!newHead) {
        log(`#${pr}: stopping train`);
        return null;
      }
      return newHead;
    };

    if (dryRun) {
      log(`#${pr}: dry run — ${stale ? 'would update branch from master' : 'branch is up to date with master'}`);
      log(`#${pr}: dry run — would wait for checks: ${REQUIRED_CHECKS.join(', ')}`);
      log(`#${pr}: dry run — would merge with squash and wait for MERGED`);
      continue;
    }

    if (conflicting(info)) {
      if (!(await resolveConflict(info.headRefOid))) return 1;
    } else if (stale) {
      if (!(await updateBranch(info.headRefOid))) return 1;
    } else {
      log(`#${pr}: branch is up to date with master`);
    }

    if (!(await waitForChecks(pr, poll))) {
      log(`#${pr}: stopping train`);
      return 1;
    }

    for (;;) {
      log(`#${pr}: merging (squash)`);
      try {
        await runner(['pr', 'merge', String(pr), '--squash', '--auto']);
      } catch (error) {
        let current;
        try {
          current = await viewPr(runner, pr);
        } catch {
          throw error;
        }
        if (current.state === 'MERGED') break;
        if (current.state === 'OPEN' && conflicting(current)) {
          if (!(await resolveAndCheck(current.headRefOid))) return 1;
          continue;
        }
        if (current.state === 'OPEN' && STACK_MERGE_REFUSAL.test(errorText(error))) {
          log(`#${pr}: part of a stack; merging (squash, async) at ${current.headRefOid}`);
          const outcome = await mergeAsync(pr, current.headRefOid, poll);
          if (outcome.status === 'merged') break;
          if (outcome.status === 'timeout') {
            log(`#${pr}: async merge did not finish; stopping train`);
            return 1;
          }
          const after = await viewPr(runner, pr);
          if (after.state === 'MERGED') break;
          if (after.state === 'OPEN' && conflicting(after)) {
            if (!(await resolveAndCheck(after.headRefOid))) return 1;
            continue;
          }
          if (after.state !== 'OPEN' || after.mergeStateStatus !== 'BEHIND') {
            log(`#${pr}: async merge failed: ${outcome.message}; stopping train`);
            return 1;
          }
          log(`#${pr}: branch fell behind master while merging`);
          if (!(await updateBranch(after.headRefOid))) return 1;
          if (!(await waitForChecks(pr, poll))) {
            log(`#${pr}: stopping train`);
            return 1;
          }
          continue;
        }
        if (current.state === 'OPEN' && current.mergeStateStatus === 'BEHIND') {
          log(`#${pr}: branch fell behind master while merging`);
          if (!(await updateBranch(current.headRefOid))) return 1;
          if (!(await waitForChecks(pr, poll))) {
            log(`#${pr}: stopping train`);
            return 1;
          }
          continue;
        }
        throw error;
      }
      const outcome = await waitForMerged(pr, poll);
      if (outcome.status === 'merged') break;
      if (outcome.status === 'closed') {
        log(`#${pr}: PR closed before merging; stopping train`);
        return 1;
      }
      if (outcome.status === 'conflicting') {
        if (!(await resolveAndCheck(outcome.headRefOid))) return 1;
        continue;
      }
      if (outcome.status === 'timeout') {
        log(`#${pr}: PR did not merge; stopping train`);
        return 1;
      }
      log(`#${pr}: branch fell behind master while waiting to merge`);
      if (!(await updateBranch(outcome.headRefOid))) return 1;
      if (!(await waitForChecks(pr, poll))) {
        log(`#${pr}: stopping train`);
        return 1;
      }
    }
    log(`#${pr}: merged`);
  }

  log(`Merge train finished: ${prNumbers.length} PR(s) processed`);
  return 0;
}

function parseArgs(argv) {
  const dryRun = argv.includes('--dry-run');
  const numbers = [];
  for (const arg of argv) {
    if (arg === '--dry-run') continue;
    if (!/^[1-9][0-9]*$/.test(arg)) return { error: `Expected PR numbers and optional --dry-run, got: ${arg}` };
    numbers.push(Number(arg));
  }
  if (!numbers.length) return { error: 'Provide at least one PR number.' };
  return { numbers, dryRun };
}

async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(parsed.error);
    console.error('Usage: node scripts/merge-train.mjs [--dry-run] <PR> [<PR> ...]');
    return 2;
  }
  try {
    return await runMergeTrain(parsed.numbers, { dryRun: parsed.dryRun });
  } catch (error) {
    const detail = typeof error?.stderr === 'string' && error.stderr.trim()
      ? error.stderr.trim()
      : error instanceof Error ? error.message : String(error);
    console.error(`Merge train failed: ${detail}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
