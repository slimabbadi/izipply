// Read-only progress dashboard for delegated batches. Issue, PR, review, CI and merge state come from
// read-only `gh` commands; worker/dependency state comes from an explicit portable checkpoint JSON file.
// This never reads the T3 database, writes GitHub state or calls another CLI. Usage: see USAGE below.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const ISSUE_VIEW_FIELDS = 'number,title,state,stateReason,url';
export const PR_VIEW_FIELDS = 'number,title,state,isDraft,mergeable,mergeStateStatus,mergedAt,reviewDecision,reviews,statusCheckRollup,url';
export const WORKER_STATUSES = ['pending', 'running', 'complete', 'blocked', 'failed', 'unknown'];

export const USAGE = [
  'Usage: node scripts/orchestrator-status.mjs --checkpoint <file> [--json]',
  '',
  'Read-only progress dashboard for a delegated batch.',
  'Issue, PR, review, CI and merge state come from read-only `gh` commands.',
  'Worker status, dependencies, files, next actions and overlaps come from the checkpoint JSON.',
  'Use `-` as the checkpoint path to read JSON from stdin.',
  '',
  'Options:',
  '  --checkpoint <file>  Portable checkpoint JSON file (required)',
  '  --json               Print JSON instead of the text table',
  '  --help, -h           Show this usage',
].join('\n');

const TOP_LEVEL_FIELDS = new Set(['version', 'batch', 'generatedAt', 'items']);
const ITEM_FIELDS = new Set([
  'issue',
  'pr',
  'worker',
  'workerStatus',
  'branch',
  'commit',
  'files',
  'dependsOn',
  'nextAction',
  'lastVerified',
]);

const WORKER_LABELS = {
  pending: 'Pending',
  running: 'Running',
  complete: 'Complete',
  blocked: 'Blocked',
  failed: 'Failed',
  unknown: 'Unknown',
};
const REVIEW_LABELS = {
  approved: 'Approved',
  'changes-requested': 'Changes requested',
  pending: 'Pending',
  commented: 'Commented',
  unknown: 'Unknown',
};
const CI_LABELS = {
  passed: 'Passed',
  failed: 'Failed',
  pending: 'Pending',
  unknown: 'Unknown',
};
const MERGE_LABELS = {
  merged: 'Merged',
  open: 'Open',
  draft: 'Draft',
  conflicts: 'Conflicts',
  behind: 'Behind',
  closed: 'Closed',
  unknown: 'Unknown',
};
const DEPENDENCY_LABELS = {
  pending: 'pending',
  'not-planned': 'not planned',
  unknown: 'unknown',
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function rejectUnknownFields(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${label} has unknown field "${key}".`);
  }
}

function optionalText(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be a non-empty string.`);
  return value.trim();
}

function normalizeRepoPath(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be a non-empty repo-relative path.`);
  let path = value.trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+/g, '/');
  if (path.startsWith('/')) throw new Error(`${label} must be repo-relative, got "${value}".`);
  if (!path || path.split('/').includes('..')) throw new Error(`${label} must stay inside the repository, got "${value}".`);
  return path;
}

function validateItems(value) {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Checkpoint items must be a non-empty array.');
  const issues = new Set();
  return value.map((rawItem, index) => {
    const label = `Checkpoint item ${index + 1}`;
    if (!isPlainObject(rawItem)) throw new Error(`${label} must be a JSON object.`);
    rejectUnknownFields(rawItem, ITEM_FIELDS, label);
    if (!isPositiveInteger(rawItem.issue)) throw new Error(`${label} must have a positive integer issue.`);
    if (issues.has(rawItem.issue)) throw new Error(`Duplicate checkpoint issue: #${rawItem.issue}`);
    issues.add(rawItem.issue);

    let pr = null;
    if (rawItem.pr !== undefined && rawItem.pr !== null) {
      if (!isPositiveInteger(rawItem.pr)) throw new Error(`${label} pr must be a positive integer or null.`);
      pr = rawItem.pr;
    }

    const workerStatus = rawItem.workerStatus ?? 'unknown';
    if (!WORKER_STATUSES.includes(workerStatus)) {
      throw new Error(`${label} workerStatus must be one of ${WORKER_STATUSES.join(', ')}.`);
    }

    const files = [];
    if (rawItem.files !== undefined && rawItem.files !== null) {
      if (!Array.isArray(rawItem.files)) throw new Error(`${label} files must be an array.`);
      const seen = new Set();
      for (const [fileIndex, file] of rawItem.files.entries()) {
        const normalized = normalizeRepoPath(file, `${label} files[${fileIndex}]`);
        if (!seen.has(normalized)) {
          seen.add(normalized);
          files.push(normalized);
        }
      }
    }

    const dependsOn = [];
    if (rawItem.dependsOn !== undefined && rawItem.dependsOn !== null) {
      if (!Array.isArray(rawItem.dependsOn)) throw new Error(`${label} dependsOn must be an array.`);
      const seen = new Set();
      for (const dependency of rawItem.dependsOn) {
        if (!isPositiveInteger(dependency)) throw new Error(`${label} dependsOn must contain positive issue numbers.`);
        if (dependency === rawItem.issue) throw new Error(`Checkpoint issue #${rawItem.issue} cannot depend on itself.`);
        if (!seen.has(dependency)) {
          seen.add(dependency);
          dependsOn.push(dependency);
        }
      }
      dependsOn.sort((a, b) => a - b);
    }

    return {
      issue: rawItem.issue,
      pr,
      worker: optionalText(rawItem.worker, `${label} worker`),
      workerStatus,
      branch: optionalText(rawItem.branch, `${label} branch`),
      commit: optionalText(rawItem.commit, `${label} commit`),
      files,
      dependsOn,
      nextAction: optionalText(rawItem.nextAction, `${label} nextAction`),
      lastVerified: optionalText(rawItem.lastVerified, `${label} lastVerified`),
    };
  });
}

/** Validates a portable checkpoint and fills explicit defaults for missing optional fields. */
export function validateCheckpoint(value) {
  if (!isPlainObject(value)) throw new Error('Checkpoint must be a JSON object.');
  rejectUnknownFields(value, TOP_LEVEL_FIELDS, 'Checkpoint');
  if (value.version !== 1) throw new Error('Checkpoint version must be 1.');
  const batch = optionalText(value.batch, 'Checkpoint batch');
  const generatedAt = optionalText(value.generatedAt, 'Checkpoint generatedAt');
  if (generatedAt !== null && Number.isNaN(Date.parse(generatedAt))) {
    throw new Error('Checkpoint generatedAt must be an ISO 8601 timestamp.');
  }
  return {
    version: 1,
    batch,
    generatedAt,
    items: validateItems(value.items),
  };
}

export function readCheckpointFile(source) {
  const text = source === '-' ? readFileSync(0, 'utf8') : readFileSync(source, 'utf8');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Checkpoint ${source === '-' ? 'stdin' : source} is not valid JSON: ${cleanErrorMessage(error)}`);
  }
}

function cleanErrorMessage(error) {
  let text = '';
  if (typeof error === 'string') text = error;
  else if (error && typeof error === 'object') {
    if (error.stderr !== undefined && error.stderr !== null && String(error.stderr).trim()) text = String(error.stderr);
    else if (error.message !== undefined) text = String(error.message);
  }
  if (!text) text = String(error);
  const line = text.split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? 'unknown error';
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

function normalizeNullableText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeUpperText(value) {
  return normalizeNullableText(value)?.toUpperCase() ?? null;
}

function normalizeIssueState(value) {
  const state = normalizeUpperText(value);
  if (state === 'OPEN') return 'open';
  if (state === 'CLOSED') return 'closed';
  return 'unknown';
}

function normalizeIssueReason(value) {
  const reason = normalizeUpperText(value)?.replaceAll('-', '_');
  if (reason === 'COMPLETED') return 'completed';
  if (reason === 'NOT_PLANNED') return 'not-planned';
  return null;
}

function normalizePrState(value) {
  const state = normalizeUpperText(value);
  if (state === 'OPEN') return 'open';
  if (state === 'CLOSED') return 'closed';
  if (state === 'MERGED') return 'merged';
  return 'unknown';
}

function parseGhJson(output, label) {
  let data;
  try {
    data = JSON.parse(output);
  } catch {
    throw new Error(`gh returned invalid JSON for ${label} view.`);
  }
  if (!isPlainObject(data)) throw new Error(`gh returned an unexpected ${label} view response.`);
  return data;
}

async function readIssue(runner, number) {
  const output = await runner(['issue', 'view', String(number), '--json', ISSUE_VIEW_FIELDS]);
  const data = parseGhJson(output, 'issue');
  return {
    number,
    state: normalizeIssueState(data.state),
    stateReason: normalizeIssueReason(data.stateReason),
    title: normalizeNullableText(data.title),
    url: normalizeNullableText(data.url),
  };
}

async function readPr(runner, number) {
  const output = await runner(['pr', 'view', String(number), '--json', PR_VIEW_FIELDS]);
  const data = parseGhJson(output, 'pull request');
  return {
    number,
    state: normalizePrState(data.state),
    isDraft: typeof data.isDraft === 'boolean' ? data.isDraft : null,
    mergeable: normalizeUpperText(data.mergeable),
    mergeStateStatus: normalizeUpperText(data.mergeStateStatus),
    mergedAt: normalizeNullableText(data.mergedAt),
    title: normalizeNullableText(data.title),
    url: normalizeNullableText(data.url),
    reviewDecision: typeof data.reviewDecision === 'string' ? data.reviewDecision : '',
    reviews: Array.isArray(data.reviews) ? data.reviews : [],
    statusCheckRollup: Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : [],
  };
}

function classifyCheck(raw, order) {
  if (!isPlainObject(raw)) return null;
  const typename = typeof raw.__typename === 'string' ? raw.__typename : '';
  const isStatusContext = typename === 'StatusContext'
    || (!('status' in raw) && !('conclusion' in raw) && ('context' in raw || 'state' in raw));
  if (isStatusContext) {
    const name = normalizeNullableText(raw.context) ?? normalizeNullableText(raw.name) ?? 'unnamed check';
    const state = normalizeUpperText(raw.state);
    let bucket = 'unknown';
    if (state === 'SUCCESS') bucket = 'pass';
    else if (state === 'PENDING' || state === 'EXPECTED') bucket = 'pending';
    else if (state === 'FAILURE' || state === 'ERROR') bucket = 'fail';
    return { name, state: bucket, timestamp: normalizeNullableText(raw.createdAt) ?? '', order };
  }
  const name = normalizeNullableText(raw.name) ?? normalizeNullableText(raw.context) ?? 'unnamed check';
  const status = normalizeUpperText(raw.status);
  const conclusion = normalizeUpperText(raw.conclusion);
  let state = 'unknown';
  if (conclusion) {
    if (conclusion === 'SUCCESS' || conclusion === 'NEUTRAL' || conclusion === 'SKIPPED') state = 'pass';
    else if ([
      'FAILURE',
      'ERROR',
      'CANCELLED',
      'TIMED_OUT',
      'ACTION_REQUIRED',
      'STARTUP_FAILURE',
      'STALE',
    ].includes(conclusion)) state = 'fail';
  } else if (status === 'QUEUED' || status === 'IN_PROGRESS' || status === 'WAITING' || status === 'PENDING' || status === 'REQUESTED') {
    state = 'pending';
  }
  const timestamp = normalizeNullableText(raw.completedAt) ?? normalizeNullableText(raw.startedAt) ?? '';
  return { name, state, timestamp, order };
}

function isNewerCheck(candidate, current) {
  const candidateTime = Date.parse(candidate.timestamp);
  const currentTime = Date.parse(current.timestamp);
  if (!Number.isNaN(candidateTime) && !Number.isNaN(currentTime)) {
    return candidateTime > currentTime || (candidateTime === currentTime && candidate.order >= current.order);
  }
  if (!Number.isNaN(candidateTime)) return true;
  if (!Number.isNaN(currentTime)) return false;
  return candidate.order >= current.order;
}

/** Aggregates GitHub statusCheckRollup, keeping the latest check run per name so a stale run cannot mislead. */
export function deriveChecks(rollup) {
  const latest = new Map();
  if (Array.isArray(rollup)) {
    rollup.forEach((raw, order) => {
      const check = classifyCheck(raw, order);
      if (!check) return;
      const current = latest.get(check.name);
      if (!current || isNewerCheck(check, current)) latest.set(check.name, check);
    });
  }
  const checks = [...latest.values()];
  const failing = checks.filter((check) => check.state === 'fail').map((check) => check.name).sort();
  const pending = checks.filter((check) => check.state === 'pending').map((check) => check.name).sort();
  const unknown = checks.filter((check) => check.state === 'unknown');
  let status = 'unknown';
  if (checks.length > 0) {
    if (failing.length > 0) status = 'failed';
    else if (pending.length > 0) status = 'pending';
    else if (unknown.length === 0) status = 'passed';
  }
  return { status, failing, pending };
}

/** Derives review status from reviewDecision, falling back to submitted reviews without guessing approval. */
export function deriveReview(decisionValue, reviewsValue) {
  const decision = normalizeUpperText(decisionValue);
  if (decision === 'APPROVED') return { status: 'approved', decision };
  if (decision === 'CHANGES_REQUESTED') return { status: 'changes-requested', decision };
  if (decision === 'REVIEW_REQUIRED') return { status: 'pending', decision };
  if (decision !== null) return { status: 'unknown', decision };

  const reviews = Array.isArray(reviewsValue) ? reviewsValue : [];
  const latestByReviewer = new Map();
  let commented = false;
  reviews.forEach((review, index) => {
    if (!isPlainObject(review)) return;
    const state = normalizeUpperText(review.state);
    if (state === 'COMMENTED') commented = true;
    if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(state ?? '')) return;
    const reviewer = isPlainObject(review.author) && typeof review.author.login === 'string'
      ? review.author.login
      : `unknown-${index}`;
    const entry = {
      state,
      submittedAt: normalizeNullableText(review.submittedAt) ?? '',
      index,
    };
    const current = latestByReviewer.get(reviewer);
    if (!current) {
      latestByReviewer.set(reviewer, entry);
      return;
    }
    const entryTime = Date.parse(entry.submittedAt);
    const currentTime = Date.parse(current.submittedAt);
    const newer = !Number.isNaN(entryTime) && !Number.isNaN(currentTime)
      ? entryTime > currentTime || (entryTime === currentTime && entry.index >= current.index)
      : !Number.isNaN(entryTime) || (Number.isNaN(currentTime) && entry.index >= current.index);
    if (newer) latestByReviewer.set(reviewer, entry);
  });
  const states = [...latestByReviewer.values()].map((entry) => entry.state);
  if (states.includes('CHANGES_REQUESTED')) return { status: 'changes-requested', decision: null };
  if (states.includes('APPROVED')) return { status: 'approved', decision: null };
  if (commented) return { status: 'commented', decision: null };
  return { status: 'unknown', decision: null };
}

/** Derives merge progress from the PR state and GitHub mergeability fields. */
export function deriveMerge(pr) {
  if (!pr) return { status: 'unknown', mergeable: null, mergeStateStatus: null };
  const mergeable = pr.mergeable ?? null;
  const mergeStateStatus = pr.mergeStateStatus ?? null;
  if (pr.state === 'merged') return { status: 'merged', mergeable, mergeStateStatus };
  if (pr.state === 'closed') return { status: 'closed', mergeable, mergeStateStatus };
  if (pr.state !== 'open') return { status: 'unknown', mergeable, mergeStateStatus };
  if (mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY') {
    return { status: 'conflicts', mergeable, mergeStateStatus };
  }
  if (pr.isDraft === true) return { status: 'draft', mergeable, mergeStateStatus };
  if (mergeStateStatus === 'BEHIND') return { status: 'behind', mergeable, mergeStateStatus };
  return { status: 'open', mergeable, mergeStateStatus };
}

async function attemptRead(read) {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    return { ok: false, error: cleanErrorMessage(error) };
  }
}

async function readItemStatus(item, runner) {
  const [issueResult, prResult] = await Promise.all([
    attemptRead(() => readIssue(runner, item.issue)),
    item.pr === null ? Promise.resolve(null) : attemptRead(() => readPr(runner, item.pr)),
  ]);
  const errors = [];
  if (!issueResult.ok) errors.push({ source: 'issue', message: issueResult.error });
  if (prResult && !prResult.ok) errors.push({ source: 'pr', message: prResult.error });

  const issueRead = issueResult.ok ? issueResult.value : null;
  const issue = issueRead ?? {
    number: item.issue,
    state: 'unknown',
    stateReason: null,
    title: null,
    url: null,
  };
  const prRead = prResult && prResult.ok ? prResult.value : null;
  const pr = item.pr === null ? null : {
    number: item.pr,
    state: prRead?.state ?? 'unknown',
    isDraft: prRead?.isDraft ?? null,
    title: prRead?.title ?? null,
    url: prRead?.url ?? null,
    mergedAt: prRead?.mergedAt ?? null,
  };
  const review = prRead ? deriveReview(prRead.reviewDecision, prRead.reviews) : { status: 'unknown', decision: null };
  const ci = prRead ? deriveChecks(prRead.statusCheckRollup) : { status: 'unknown', failing: [], pending: [] };
  const merge = deriveMerge(prRead);

  return {
    issue,
    pr,
    worker: {
      name: item.worker,
      status: item.workerStatus,
      branch: item.branch,
      commit: item.commit,
    },
    review,
    ci,
    merge,
    files: item.files,
    dependencies: [],
    blockedBy: [],
    overlapsWith: [],
    nextAction: item.nextAction,
    lastVerified: item.lastVerified,
    errors,
  };
}

function dependencyStatus(itemByIssue, issue) {
  const target = itemByIssue.get(issue);
  if (!target) return 'unknown';
  if (target.merge.status === 'merged') return 'satisfied';
  if (target.issue.state === 'closed' && target.issue.stateReason === 'completed') return 'satisfied';
  if (target.issue.state === 'closed' && target.issue.stateReason === 'not-planned') return 'not-planned';
  if (target.merge.status === 'closed' || target.issue.state === 'open') return 'pending';
  return 'unknown';
}

function findOverlaps(items) {
  const overlaps = [];
  for (let left = 0; left < items.length; left += 1) {
    const leftFiles = new Set(items[left].files);
    for (let right = left + 1; right < items.length; right += 1) {
      const shared = [...new Set(items[right].files.filter((file) => leftFiles.has(file)))].sort();
      if (shared.length === 0) continue;
      const issues = [items[left].issue.number, items[right].issue.number].sort((a, b) => a - b);
      overlaps.push({ issues, files: shared });
    }
  }
  return overlaps.sort((a, b) => a.issues[0] - b.issues[0] || a.issues[1] - b.issues[1]);
}

/** Builds the status report from a checkpoint and injected read-only GitHub runner. */
export async function buildOrchestratorStatus(checkpointInput, options = {}) {
  const { runner = defaultRunner } = options;
  const checkpoint = validateCheckpoint(checkpointInput);
  const items = await Promise.all(checkpoint.items.map((item) => readItemStatus(item, runner)));
  const itemByIssue = new Map(items.map((item) => [item.issue.number, item]));
  const checkpointByIssue = new Map(checkpoint.items.map((item) => [item.issue, item]));

  for (const item of items) {
    const source = checkpointByIssue.get(item.issue.number);
    item.dependencies = source.dependsOn.map((dependency) => ({
      issue: dependency,
      status: dependencyStatus(itemByIssue, dependency),
    }));
    item.blockedBy = item.dependencies
      .filter((dependency) => dependency.status !== 'satisfied')
      .map((dependency) => dependency.issue);
  }

  const overlaps = findOverlaps(items);
  for (const item of items) {
    item.overlapsWith = overlaps
      .filter((overlap) => overlap.issues.includes(item.issue.number))
      .map((overlap) => overlap.issues.find((issue) => issue !== item.issue.number))
      .sort((a, b) => a - b);
  }

  const blocked = items
    .filter((item) => item.blockedBy.length > 0)
    .map((item) => ({
      issue: item.issue.number,
      waitingOn: item.dependencies.filter((dependency) => dependency.status !== 'satisfied'),
    }));
  const openPrStatuses = new Set(['open', 'draft', 'conflicts', 'behind']);
  const outstandingApprovals = items
    .filter((item) => item.pr && openPrStatuses.has(item.merge.status) && item.review.status !== 'approved')
    .map((item) => ({ issue: item.issue.number, pr: item.pr.number, review: item.review.status }));
  const stalledBranches = items
    .filter((item) => item.pr && (item.merge.status === 'conflicts' || item.merge.status === 'behind'))
    .map((item) => ({ issue: item.issue.number, pr: item.pr.number, status: item.merge.status }));

  const failuresByCheck = new Map();
  for (const item of items) {
    if (!item.pr) continue;
    for (const check of new Set(item.ci.failing)) {
      if (!failuresByCheck.has(check)) failuresByCheck.set(check, new Set());
      failuresByCheck.get(check).add(item.issue.number);
    }
  }
  const repeatedCiFailures = [...failuresByCheck.entries()]
    .filter(([, issues]) => issues.size >= 2)
    .map(([check, issues]) => ({ check, issues: [...issues].sort((a, b) => a - b) }))
    .sort((a, b) => a.check.localeCompare(b.check));

  const errors = items.flatMap((item) => item.errors.map((error) => ({
    issue: item.issue.number,
    source: error.source,
    message: error.message,
  })));
  const ok = errors.length === 0;

  return {
    version: 1,
    batch: checkpoint.batch,
    generatedAt: checkpoint.generatedAt,
    items,
    overlaps,
    blocked,
    outstandingApprovals,
    stalledBranches,
    repeatedCiFailures,
    errors,
    ok,
    exitCode: ok ? 0 : 1,
  };
}

function truncate(value, maxLength) {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1)}…`;
}

function formatPaths(files) {
  const shown = files.slice(0, 3).map((file) => `\`${file}\``);
  if (files.length > 3) shown.push(`+${files.length - 3} more`);
  return shown.join(', ');
}

/** Formats a report as a compact terminal table plus only the attention sections that have entries. */
export function formatText(report) {
  const count = report.items.length;
  const heading = `Batch: ${report.batch ?? 'unnamed'} — ${count} item${count === 1 ? '' : 's'}`;
  const lines = [report.generatedAt ? `${heading}, checkpoint ${report.generatedAt}` : heading];
  const rows = report.items.map((item) => ({
    issue: `#${item.issue.number}`,
    pr: item.pr ? `#${item.pr.number}` : '—',
    worker: WORKER_LABELS[item.worker.status] ?? 'Unknown',
    review: item.pr ? REVIEW_LABELS[item.review.status] : '—',
    ci: item.pr ? CI_LABELS[item.ci.status] : '—',
    merge: item.pr ? MERGE_LABELS[item.merge.status] : '—',
    title: truncate(item.issue.title ?? item.pr?.title ?? '—', 60),
  }));
  const columns = [
    ['ISSUE', 'issue'],
    ['PR', 'pr'],
    ['WORKER', 'worker'],
    ['REVIEW', 'review'],
    ['CI', 'ci'],
    ['MERGE', 'merge'],
    ['TITLE', 'title'],
  ];
  const widths = columns.map(([label, key]) => Math.max(label.length, ...rows.map((row) => row[key].length)));
  const formatRow = (row) => columns
    .map(([, key], index) => (index === columns.length - 1 ? row[key] : row[key].padEnd(widths[index])))
    .join('  ');
  lines.push(formatRow(Object.fromEntries(columns.map(([label, key]) => [key, label]))));
  for (const row of rows) lines.push(formatRow(row));

  const sections = [];
  if (report.errors.length > 0) {
    sections.push(['Errors', report.errors.map((error) => (
      `#${error.issue} ${error.source} read failed: ${error.message}`
    ))]);
  }
  if (report.blocked.length > 0) {
    sections.push(['Blocked', report.blocked.map((item) => (
      `#${item.issue} waits on ${item.waitingOn.map((dependency) => (
        `#${dependency.issue} (${DEPENDENCY_LABELS[dependency.status]})`
      )).join(', ')}`
    ))]);
  }
  if (report.overlaps.length > 0) {
    sections.push(['Overlaps', report.overlaps.map((overlap) => (
      `${overlap.issues.map((issue) => `#${issue}`).join(' and ')} share ${formatPaths(overlap.files)}`
    ))]);
  }
  if (report.stalledBranches.length > 0) {
    sections.push(['Stalled branches', report.stalledBranches.map((branch) => (
      `#${branch.issue} (PR #${branch.pr}) — ${branch.status}`
    ))]);
  }
  if (report.repeatedCiFailures.length > 0) {
    sections.push(['Repeated CI failures', report.repeatedCiFailures.map((failure) => (
      `\`${failure.check}\` failed on ${failure.issues.map((issue) => `#${issue}`).join(', ')}`
    ))]);
  }
  if (report.outstandingApprovals.length > 0) {
    sections.push(['Outstanding approvals', report.outstandingApprovals.map((approval) => (
      `#${approval.issue} (PR #${approval.pr}) — ${REVIEW_LABELS[approval.review]}`
    ))]);
  }
  if (sections.length === 0) {
    lines.push('', 'No errors, blockers, overlaps, stalled branches, repeated CI failures or outstanding approvals.');
  } else {
    for (const [title, entries] of sections) {
      lines.push('', `${title}:`);
      for (const entry of entries) lines.push(`- ${entry}`);
    }
  }
  return lines.join('\n');
}

export function parseCliArgs(argv) {
  let checkpoint = null;
  let json = false;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--checkpoint') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) return { error: 'Missing file path after --checkpoint.' };
      checkpoint = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--checkpoint=')) {
      const value = arg.slice('--checkpoint='.length);
      if (!value) return { error: 'Missing file path after --checkpoint.' };
      checkpoint = value;
      continue;
    }
    return { error: `Unknown argument: ${arg}` };
  }
  if (!help && !checkpoint) return { error: 'Missing required --checkpoint <file>.' };
  return { help, json, checkpoint };
}

export async function runCli(argv, options = {}) {
  const {
    runner = defaultRunner,
    stdout = (text) => process.stdout.write(`${text}\n`),
    stderr = (text) => process.stderr.write(`${text}\n`),
    readCheckpoint = readCheckpointFile,
  } = options;
  const parsed = parseCliArgs(argv);
  if (parsed.error) {
    stderr(parsed.error);
    stderr(USAGE);
    return 2;
  }
  if (parsed.help) {
    stdout(USAGE);
    return 0;
  }
  let checkpoint;
  try {
    checkpoint = validateCheckpoint(readCheckpoint(parsed.checkpoint));
  } catch (error) {
    stderr(`Checkpoint error: ${cleanErrorMessage(error)}`);
    return 2;
  }
  const report = await buildOrchestratorStatus(checkpoint, { runner });
  stdout(parsed.json ? JSON.stringify(report, null, 2) : formatText(report));
  return report.exitCode;
}

function defaultRunner(args) {
  return execFileAsync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .then(({ stdout }) => stdout);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(cleanErrorMessage(error));
    process.exitCode = 1;
  });
}
