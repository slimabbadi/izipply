// Verifies that a Vercel recovery request comes from the trusted Release workflow tag run, decides
// whether an interrupted promotion still needs the recorded deployment state, and dispatches the
// tag-scoped recovery workflow for failed runs.
// Usage:
//   node scripts/vercel-recovery.mjs inspect --repo owner/repo --run-id 123 --tag v1.2.3 \
//     --target demo --head-sha <40 hex> --github-output "$GITHUB_OUTPUT"
//   node scripts/vercel-recovery.mjs dispatch --repo owner/repo --run-id 123 --tag v1.2.3 \
//     --head-sha <40 hex>
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const RELEASE_WORKFLOW = '.github/workflows/release.yml';
const RECOVERY_WORKFLOW = 'recover-vercel-release.yml';
const RECOVERY_WORKFLOW_PATH = '.github/workflows/recover-vercel-release.yml';
const PROMOTE_STEP = 'Promote, check the live address, and switch back if it fails';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TAG = /^v[0-9A-Za-z._-]+$/;
const RUN_ID = /^[1-9][0-9]*$/;
const SHA = /^[0-9a-f]{40}$/;
const TARGETS = ['demo', 'site'];
const RECOVERABLE = new Set(['failure', 'cancelled', 'timed_out']);

function fail(message) {
  throw new Error(message);
}

function validateCommon({ repo, runId, tag, headSha }) {
  if (!REPO.test(repo ?? '')) fail('Invalid repository.');
  if (!RUN_ID.test(String(runId ?? ''))) fail('Invalid run_id.');
  if (!TAG.test(tag ?? '')) fail('Invalid release tag.');
  if (!SHA.test(headSha ?? '')) fail('Invalid checked-out tag commit.');
}

function validateInputs(inputs) {
  validateCommon(inputs);
  if (!TARGETS.includes(inputs.target)) fail('Invalid recovery target.');
}

function artifactName(target, attempt) {
  return `vercel-release-state-${target}-${attempt}`;
}

function one(values, label) {
  if (values.length !== 1) fail(`Expected exactly one ${label}, found ${values.length}.`);
  return values[0];
}

function checkRunTrust({ repo, runId, tag, headSha, run }) {
  validateCommon({ repo, runId, tag, headSha });
  if (!run || String(run.id) !== String(runId)) fail('The run response does not match run_id.');
  if (run.repository?.full_name !== repo || run.head_repository?.full_name !== repo) {
    fail('The release run is not from this repository.');
  }
  if (run.event !== 'push') fail(`The release run event is ${run.event}, not push.`);
  if (run.path !== RELEASE_WORKFLOW) fail(`The release run workflow is ${run.path}, not ${RELEASE_WORKFLOW}.`);
  if (run.head_branch !== tag) fail(`The release run tag is ${run.head_branch}, not ${tag}.`);
  if (run.head_sha !== headSha) fail('The release run commit does not match the checked-out tag.');
  if ((run.pull_requests ?? []).length !== 0) fail('The release run is attached to a pull request.');
  if (run.status !== 'completed') fail(`The release run is ${run.status}, not completed.`);
  if (run.conclusion !== 'success' && !RECOVERABLE.has(run.conclusion)) {
    fail(`The release run conclusion is ${run.conclusion}, not a recoverable failure.`);
  }
  const attempt = run.run_attempt;
  if (!Number.isInteger(attempt) || attempt < 1) fail('The release run has no valid attempt number.');
  return { attempt, succeeded: run.conclusion === 'success' };
}

/**
 * Pure check over GitHub API responses for a recovery run. Returns { action: 'skip', reason }
 * or { action: 'recover', artifact, attempt }. Throws on untrusted or incomplete evidence.
 */
export function inspectReleaseRun({ repo, runId, tag, target, headSha, run, jobs, artifacts }) {
  validateInputs({ repo, runId, tag, target, headSha });
  const { attempt, succeeded } = checkRunTrust({ repo, runId, tag, headSha, run });
  if (succeeded) return { action: 'skip', reason: 'the release run already succeeded' };

  if (!Array.isArray(jobs?.jobs)) fail('The jobs response is malformed.');
  if (typeof jobs.total_count === 'number' && jobs.total_count !== jobs.jobs.length) {
    fail('The jobs response is incomplete.');
  }
  const job = one(
    jobs.jobs.filter((candidate) => candidate.name === `Deploy the ${target}`),
    `deploy job for ${target}`,
  );
  if (job.run_attempt !== attempt) fail('The deploy job is not from the latest run attempt.');
  if (job.status !== 'completed') fail(`The deploy job is ${job.status}, not completed.`);
  if (job.conclusion === 'skipped') return { action: 'skip', reason: 'the deploy job was skipped' };
  if (job.conclusion === 'success') return { action: 'skip', reason: 'the deploy job already succeeded' };
  if (!RECOVERABLE.has(job.conclusion)) {
    fail(`The deploy job conclusion is ${job.conclusion}, not a recoverable failure.`);
  }

  if (!Array.isArray(artifacts?.artifacts)) fail('The artifacts response is malformed.');
  if (typeof artifacts.total_count === 'number' && artifacts.total_count !== artifacts.artifacts.length) {
    fail('The artifacts response is incomplete.');
  }
  const name = artifactName(target, attempt);
  const matching = artifacts.artifacts.filter((artifact) => artifact.name === name);
  if (matching.length > 1) fail(`Duplicate deployment state artifacts named ${name}.`);
  const artifact = matching[0];

  const steps = Array.isArray(job.steps) ? job.steps : [];
  const promote = steps.filter((step) => step.name === PROMOTE_STEP);
  if (promote.length > 1) fail('Duplicate promotion steps in the deploy job.');
  const step = promote[0];
  if (step?.conclusion === 'success') return { action: 'skip', reason: 'the promotion already succeeded' };
  if (!step) {
    if (!artifact) return { action: 'skip', reason: 'no deployment state was recorded, so nothing was promoted' };
    fail('The deploy job has no promotion step to verify.');
  }
  if (step.conclusion === 'skipped') {
    return { action: 'skip', reason: 'the promotion did not start' };
  }
  if (artifact?.expired) fail(`Deployment state artifact ${name} has expired.`);
  if (!artifact) fail(`No unexpired state artifact ${name} exists for the failed promotion.`);
  const runnerLost = step.status === 'in_progress' && step.conclusion === null;
  if (!runnerLost && !RECOVERABLE.has(step.conclusion)) {
    fail(`The promotion step conclusion is ${String(step.conclusion)}, not an interrupted result.`);
  }
  return { action: 'recover', artifact: name, attempt };
}

/**
 * Pure plan for the workflow_run dispatcher. Verifies the tag still points at the run commit, the
 * run is a trusted failed Release run, and the recovery workflow and state artifacts exist at the
 * tag, then returns the targets to dispatch. Throws when the source does not match the pinned trust.
 */
export function planRecoveryDispatch({ repo, runId, tag, headSha, tagSha, run, workflowAtTag, artifacts }) {
  validateCommon({ repo, runId, tag, headSha });
  if (tagSha !== headSha) fail(`Release tag ${tag} no longer points at ${headSha}.`);
  const { attempt, succeeded } = checkRunTrust({ repo, runId, tag, headSha, run });
  if (succeeded) return { targets: [], message: 'the release run already succeeded' };
  if (!workflowAtTag) {
    return { targets: [], message: `release tag ${tag} predates the recovery workflow; use the Vercel dashboard` };
  }
  if (!Array.isArray(artifacts?.artifacts)) fail('The artifacts response is malformed.');
  if (typeof artifacts.total_count === 'number' && artifacts.total_count !== artifacts.artifacts.length) {
    fail('The artifacts response is incomplete.');
  }
  const targets = [];
  for (const target of TARGETS) {
    const name = artifactName(target, attempt);
    const matching = artifacts.artifacts.filter((artifact) => artifact.name === name);
    if (matching.length > 1) fail(`Duplicate deployment state artifacts named ${name}.`);
    if (matching[0] && !matching[0].expired) targets.push(target);
  }
  if (!targets.length) return { targets, message: 'no unexpired deployment state artifact exists' };
  return { targets, message: undefined };
}

function ghError(error, label) {
  const stderr = String(error.stderr ?? '').trim();
  fail(`${label} failed${stderr ? `: ${stderr}` : ''}`);
}

function ghJson(endpoint) {
  let output;
  try {
    output = execFileSync('gh', ['api', endpoint], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    ghError(error, `gh api ${endpoint}`);
  }
  try {
    return JSON.parse(output);
  } catch {
    fail(`gh api ${endpoint} returned invalid JSON.`);
  }
}

function ghExists(endpoint) {
  try {
    execFileSync('gh', ['api', endpoint], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch (error) {
    const stderr = String(error.stderr ?? '');
    if (/HTTP 404|\bNot Found\b/.test(stderr)) return false;
    ghError(error, `gh api ${endpoint}`);
  }
}

function ghExec(args) {
  try {
    execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    ghError(error, `gh ${args.slice(0, 2).join(' ')}`);
  }
}

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith('--') || value === undefined) fail('Invalid arguments.');
    values[key.slice(2)] = value;
  }
  return values;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const command = process.argv[2];
    const args = parseArgs(process.argv.slice(3));
    if (command === 'inspect') {
      const inputs = {
        repo: args.repo,
        runId: args['run-id'],
        tag: args.tag,
        target: args.target,
        headSha: args['head-sha'],
      };
      validateInputs(inputs);
      const base = `repos/${inputs.repo}/actions/runs/${inputs.runId}`;
      const result = inspectReleaseRun({
        ...inputs,
        run: ghJson(base),
        jobs: ghJson(`${base}/jobs?filter=latest&per_page=100`),
        artifacts: ghJson(`${base}/artifacts?per_page=100`),
      });
      if (args['github-output']) {
        appendFileSync(args['github-output'], `action=${result.action}\n`);
        if (result.action === 'recover') {
          appendFileSync(args['github-output'], `artifact=${result.artifact}\nattempt=${result.attempt}\n`);
        }
      }
      if (result.action === 'skip') {
        console.log(`No rollback needed: ${result.reason}.`);
      } else {
        console.log(`Recovering ${inputs.target} from state artifact ${result.artifact}.`);
      }
    } else if (command === 'dispatch') {
      const inputs = {
        repo: args.repo,
        runId: args['run-id'],
        tag: args.tag,
        headSha: args['head-sha'],
      };
      validateCommon(inputs);
      // Pin every lookup and the dispatch to the tag namespace so a same-named branch cannot shadow it.
      const tagRef = `refs/tags/${inputs.tag}`;
      const tagSha = ghJson(`repos/${inputs.repo}/commits/${tagRef}`)?.sha;
      const run = ghJson(`repos/${inputs.repo}/actions/runs/${inputs.runId}`);
      const workflowAtTag = ghExists(
        `repos/${inputs.repo}/contents/${RECOVERY_WORKFLOW_PATH}?ref=${tagRef}`,
      );
      const artifacts = workflowAtTag
        ? ghJson(`repos/${inputs.repo}/actions/runs/${inputs.runId}/artifacts?per_page=100`)
        : { total_count: 0, artifacts: [] };
      const plan = planRecoveryDispatch({ ...inputs, tagSha, run, workflowAtTag, artifacts });
      if (plan.message) console.log(`No recovery dispatched: ${plan.message}.`);
      for (const target of plan.targets) {
        ghExec([
          'workflow', 'run', RECOVERY_WORKFLOW,
          '--repo', inputs.repo,
          '--ref', tagRef,
          '-f', `tag=${inputs.tag}`,
          '-f', `run_id=${inputs.runId}`,
          '-f', `target=${target}`,
        ]);
        console.log(`Dispatched ${target} recovery at ${inputs.tag}.`);
      }
    } else {
      fail('Usage: vercel-recovery.mjs <inspect|dispatch> ...');
    }
  } catch (error) {
    console.error(`vercel-recovery: ${error.message}`);
    process.exitCode = 1;
  }
}
