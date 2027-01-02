// Mechanical guard for .github/workflows/*.yml so CI stays lean and bounded. Local actions in .github/actions get
// the checks that concern their steps (4, 7 and no cache writes).
// Checks every workflow for:
//   1. Top-level `concurrency` (and never unconditional `cancel-in-progress: true` on `push` workflows)
//   2. No duplicate PR + wildcard-branch `push` triggers: with `pull_request` present, push is limited to `master`
//   3. `timeout-minutes` on every non-reusable job (jobs without job-level `uses:`)
//   4. `cache:` on every `actions/setup-node` step
//   5. A `ci-result` gate job, where present, needs every other job that does not run `if: always()`, and no job
//      it needs has an `if:` condition or `continue-on-error`: GitHub counts a skipped job as passed, and a job
//      allowed to fail reports success, so every one of them always runs and can turn the result red
//   6. No Playwright `--repeat-each`: the e2e tests share one database per run, so a repeat sees the
//      data its first pass left and fails for that, not for flakiness
//   7. Every action is pinned to a full commit SHA, local `./` ones excepted: a tag can be moved to other code
//   8. No `cache-to` in a workflow that tags trigger: only that same tag could ever read the cache
//   9. With a `pull_request` trigger, `cache-to` is written only on master: a PR's cache serves that PR alone
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stripComment = (line) => {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
};

const indentOf = (line) => line.length - line.trimStart().length;

const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2');

/** Parses a scalar or block YAML list field into trimmed, unquoted string values. */
function yamlList(field) {
  if (!field) return [];
  const values = [];
  for (const raw of [field.inline, ...field.body]) {
    const line = raw.trim().replace(/^-\s*/, '');
    if (!line) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      values.push(...line.slice(1, -1).split(',').map(unquote).filter(Boolean));
    } else {
      values.push(unquote(line));
    }
  }
  return values;
}

/** Extracts lines belonging to a top-level YAML block (`key:`), excluding blank/comment-only lines. */
function topLevelBlock(lines, key) {
  const header = new RegExp(`^(["']?)${key}\\1\\s*:(.*)$`);
  const start = lines.findIndex((line) => header.test(line));
  if (start < 0) return undefined;
  const inline = header.exec(lines[start])[2].trim();
  const body = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (indentOf(line) === 0) break;
    body.push(line);
  }
  return { inline, body };
}

/** Splits an indented YAML mapping into `[key, { inline, body }]` entries at the first child indentation level. */
function childBlocks(lines) {
  const first = lines.find((line) => line.trim());
  if (!first) return [];
  const baseIndent = indentOf(first);
  const entries = [];
  let current = undefined;
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = indentOf(line);
    if (indent === baseIndent) {
      const match = /^(["']?)([A-Za-z0-9_.-]+)\1\s*:(.*)$/.exec(line.trim());
      if (match) {
        current = { key: match[2], inline: match[3].trim(), body: [] };
        entries.push(current);
      } else {
        current = undefined;
      }
    } else if (indent > baseIndent && current) {
      current.body.push(line);
    }
  }
  return entries;
}

/** Splits a `steps:` sequence into arrays of lines, one per step item (`- ...`). */
function stepItems(lines) {
  const first = lines.find((line) => line.trim());
  if (!first) return [];
  const baseIndent = indentOf(first);
  const items = [];
  let current = undefined;
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = indentOf(line);
    if (indent === baseIndent && line.trimStart().startsWith('-')) {
      current = [line];
      items.push(current);
    } else if (indent > baseIndent && current) {
      current.push(line);
    }
  }
  return items;
}

/** How many `actions/setup-node` steps under `steps:` set no `cache:` in their `with:`. */
function uncachedSetupNodes(stepsBody) {
  return stepItems(stepsBody).filter((item) => {
    if (!/(?:^|\n)\s*(?:-\s+)?["']?uses["']?\s*:\s*["']?actions\/setup-node@/m.test(item.join('\n'))) return false;
    const withIdx = item.findIndex((line) => /^\s*(?:-\s+)?with\s*:/.test(line));
    if (withIdx < 0) return true;
    const withIndent = indentOf(item[withIdx].replace(/^(\s*)-\s+/, '$1  '));
    for (let i = withIdx + 1; i < item.length; i += 1) {
      const line = item[i];
      if (!line.trim()) continue;
      if (indentOf(line) <= withIndent) break;
      if (/^\s*cache\s*:\s*\S+/.test(line)) return false;
    }
    return true;
  }).length;
}

function unpinnedUses(file, lines) {
  return lines.flatMap((line) => {
    const used = unquote(/(?:^\s*(?:-\s+)?|[{,]\s*)["']?uses["']?\s*:\s*([^\s,{}]+)/.exec(line)?.[1] ?? './');
    if (used.startsWith('./') || /@[0-9a-f]{40}$/.test(used)) return [];
    return [`${file}: "${used}" is not pinned to a full commit SHA; write owner/repo@<sha> # <version>`];
  });
}

const CACHE_WRITE = /(?:^|[\s{,])["']?(?:--)?cache-to\b/;

/** Checks a local composite action: its steps run inside the workflows that call it, so their rules apply here too. */
export function checkActionContent(file, content) {
  const lines = content.split(/\r?\n/).map(stripComment);
  const problems = unpinnedUses(file, lines);
  const steps = childBlocks(topLevelBlock(lines, 'runs')?.body ?? []).find((f) => f.key === 'steps');
  for (let i = uncachedSetupNodes(steps?.body ?? []); i > 0; i -= 1) {
    problems.push(`${file}: uses actions/setup-node without a cache (e.g. cache: pnpm)`);
  }
  if (lines.some((line) => CACHE_WRITE.test(line))) {
    problems.push(`${file}: writes a cache (cache-to), but an action cannot know which run calls it; write it in the workflow`);
  }
  return problems;
}

/** Checks a single workflow YAML string and returns a list of human-readable problems. */
export function checkWorkflowContent(file, content) {
  const problems = [];
  const lines = content.split(/\r?\n/).map(stripComment);

  // 1. Triggers (`on:`)
  const onBlock = topLevelBlock(lines, 'on');
  let hasPullRequest = false;
  let hasPush = false;
  let runsOnTags = false;
  if (onBlock) {
    if (onBlock.inline) {
      const inlineTriggers = onBlock.inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim());
      hasPullRequest = inlineTriggers.includes('pull_request');
      hasPush = inlineTriggers.includes('push');
      runsOnTags = hasPush;
    } else {
      const triggers = childBlocks(onBlock.body);
      hasPullRequest = triggers.some((t) => t.key === 'pull_request');
      const pushTrigger = triggers.find((t) => t.key === 'push');
      hasPush = Boolean(pushTrigger);
      const filters = childBlocks(pushTrigger?.body ?? []).map((c) => c.key);
      // A push trigger runs for tags when it names tags, or filters no branches.
      runsOnTags = hasPush && (filters.some((f) => f.startsWith('tags')) || !filters.some((f) => f.startsWith('branches')));
      if (hasPullRequest && pushTrigger) {
        const pushChildren = childBlocks(pushTrigger.body);
        const branches = pushChildren.find((c) => c.key === 'branches');
        const tags = pushChildren.find((c) => c.key === 'tags');
        const branchPatterns = yamlList(branches);
        if (!branchPatterns.length || branchPatterns.some((branch) => branch !== 'master') || tags) {
          problems.push(`${file}: triggers on both pull_request and unrestricted/wildcard push (runs CI twice per PR commit); restrict push to branches: [master]`);
        }
      }
    }
    if (hasPullRequest && hasPush && onBlock.inline) {
      problems.push(`${file}: triggers on both pull_request and unrestricted push; restrict push to branches: [master]`);
    }
  }

  // 2. Concurrency
  const concurrency = topLevelBlock(lines, 'concurrency');
  if (!concurrency) {
    problems.push(`${file}: missing top-level concurrency group`);
  } else if (hasPush) {
    const cancel = childBlocks(concurrency.body).find((f) => f.key === 'cancel-in-progress');
    if (cancel && /^true$/i.test(cancel.inline)) {
      problems.push(`${file}: cancel-in-progress: true on a push workflow would cancel master/release runs; gate it on github.event_name == 'pull_request'`);
    }
  }

  // 3. Jobs: timeout-minutes & setup-node cache
  const jobsBlock = topLevelBlock(lines, 'jobs');
  if (jobsBlock) {
    for (const job of childBlocks(jobsBlock.body)) {
      const fields = childBlocks(job.body);
      const isReusableCall = fields.some((f) => f.key === 'uses');
      if (!isReusableCall) {
        const timeout = fields.find((f) => f.key === 'timeout-minutes');
        const minutes = timeout ? Number(timeout.inline) : NaN;
        if (!timeout || !Number.isFinite(minutes) || minutes <= 0) {
          problems.push(`${file}: job "${job.key}" is missing a positive timeout-minutes`);
        }
      }

      const stepsField = fields.find((f) => f.key === 'steps');
      for (let i = uncachedSetupNodes(stepsField?.body ?? []); i > 0; i -= 1) {
        problems.push(`${file}: job "${job.key}" uses actions/setup-node without a cache (e.g. cache: pnpm)`);
      }
    }
    // 5. The required gate must wait for every job, or a new job could fail without blocking a merge.
    const jobs = childBlocks(jobsBlock.body);
    const gate = jobs.find((job) => job.key === 'ci-result');
    if (gate) {
      const needs = childBlocks(gate.body).find((f) => f.key === 'needs');
      const listed = new Set((needs?.inline ?? '').replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean));
      for (const job of jobs) {
        if (job.key === gate.key) continue;
        const fields = childBlocks(job.body);
        const condition = fields.find((f) => f.key === 'if');
        if (listed.has(job.key) && fields.some((f) => f.key === 'continue-on-error')) {
          problems.push(`${file}: job "${job.key}" has continue-on-error, so the ci-result gate would pass when it fails; remove it`);
        }
        if (condition && listed.has(job.key)) {
          problems.push(`${file}: job "${job.key}" has an if: condition, but the ci-result gate needs it; CI jobs always run, so filter inside a step or move the job out of this workflow`);
        }
        const runsAlways = /^always\(\)$/.test(condition?.inline ?? '');
        if (!runsAlways && !listed.has(job.key)) {
          problems.push(`${file}: the ci-result gate does not need job "${job.key}", so its failure would not block a merge`);
        }
      }
    }
  }

  problems.push(...unpinnedUses(file, lines));

  const cacheWrites = lines.filter((line) => CACHE_WRITE.test(line));
  if (runsOnTags && cacheWrites.length) {
    problems.push(`${file}: writes a cache (cache-to) on a tag run, which only the same tag can read; drop it`);
  }
  const masterOnly = /^\s*(?:-\s+)?["']?cache-to["']?\s*:\s*\$\{\{\s*github\.ref == 'refs\/heads\/master' && /;
  if (hasPullRequest && cacheWrites.some((line) => !masterOnly.test(line))) {
    problems.push(`${file}: a PR run would write a cache; write it on master only: cache-to: \${{ github.ref == 'refs/heads/master' && '...' || '' }}`);
  }

  if (lines.some((line) => /--repeat-each\b/.test(line))) {
    problems.push(`${file}: uses --repeat-each, which reruns e2e tests on the data their first pass left; run the suite again instead`);
  }

  return problems;
}

/** Checks every workflow file in `workflowsDir` and every local action in `actions/` beside it. */
export function checkWorkflowsDir(workflowsDir) {
  const files = globSync(['*.yml', '*.yaml'], { cwd: workflowsDir }).sort();
  if (!files.length) return [`No workflow files found in ${workflowsDir}`];
  const actionsDir = join(workflowsDir, '..', 'actions');
  const actions = globSync('**/action.{yml,yaml}', { cwd: actionsDir }).sort();
  return [
    ...files.flatMap((name) =>
      checkWorkflowContent(`.github/workflows/${name}`, readFileSync(join(workflowsDir, name), 'utf8'))),
    ...actions.flatMap((name) =>
      checkActionContent(`.github/actions/${name}`, readFileSync(join(actionsDir, name), 'utf8'))),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? fileURLToPath(new URL('../.github/workflows', import.meta.url));
  const problems = checkWorkflowsDir(dir);
  if (problems.length) {
    for (const problem of problems) console.error(`::error title=Workflow guard::${problem}`);
    process.exitCode = 1;
  } else {
    console.log('All workflow and action files pass CI guard checks (concurrency, triggers, timeout-minutes, setup-node cache, pinned actions).');
  }
}
