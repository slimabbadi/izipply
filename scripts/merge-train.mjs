// Merges ready pull requests one at a time under the master ruleset, which requires an up-to-date branch plus the
// "CI result" check, the three PR-guard checks and "Secret history". There is no merge queue, so each PR is updated,
// waited on and merged before the next one starts. Usage: node scripts/merge-train.mjs [--dry-run] <PR> [<PR> ...]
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

const PR_VIEW_FIELDS = 'state,isDraft,mergeable,mergeStateStatus,headRefOid,url';
const CHECKS_VIEW_FIELDS = 'name,state,bucket,link';
const RULESET_CHECKS_JQ = '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context';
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
    if (headRefOid !== oldHead) return true;
    if (now() >= deadline) {
      log(`#${pr}: timed out after ${timeoutLabel(timeoutMs)} waiting for head to update`);
      return false;
    }
    await sleep(pollIntervalMs);
  }
}

async function waitForMerged(pr, { runner, sleep, now, pollIntervalMs, timeoutMs }) {
  const deadline = now() + timeoutMs;
  for (;;) {
    const { state } = JSON.parse(await runner(['pr', 'view', String(pr), '--json', 'state']));
    if (state === 'MERGED') return true;
    if (state === 'CLOSED') return false;
    if (now() >= deadline) return false;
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
    const info = await viewPr(runner, pr);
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
    if (info.mergeable === 'CONFLICTING' || info.mergeStateStatus === 'DIRTY') {
      log(`#${pr}: PR has merge conflicts; stopping train`);
      return 1;
    }
    const stale = info.mergeStateStatus === 'BEHIND';

    if (dryRun) {
      log(`#${pr}: dry run — ${stale ? 'would update branch from master' : 'branch is up to date with master'}`);
      log(`#${pr}: dry run — would wait for checks: ${REQUIRED_CHECKS.join(', ')}`);
      log(`#${pr}: dry run — would merge with squash and wait for MERGED`);
      continue;
    }

    if (stale) {
      log(`#${pr}: updating branch from master`);
      await runner(['pr', 'update-branch', String(pr)]);
      if (!(await waitForNewHead(pr, info.headRefOid, poll))) {
        log(`#${pr}: stopping train`);
        return 1;
      }
    } else {
      log(`#${pr}: branch is up to date with master`);
    }

    if (!(await waitForChecks(pr, poll))) {
      log(`#${pr}: stopping train`);
      return 1;
    }

    log(`#${pr}: merging (squash)`);
    await runner(['pr', 'merge', String(pr), '--squash', '--auto']);
    if (!(await waitForMerged(pr, poll))) {
      log(`#${pr}: PR did not merge; stopping train`);
      return 1;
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
