// Keeps the "Flaky tests found by the nightly run" issue current. Its body lists the last run's failures, and a comment
// goes out only when that list changes, because an edited body notifies nobody.
// Usage: node scripts/flake-issue.mjs <results-dir>, with RUN_URL and the job results E2E_RESULT and CACHES_RESULT set.
import { execFileSync } from 'node:child_process';
import { changeComment, collectFailures } from './flake-report.mjs';

const TITLE = 'Flaky tests found by the nightly run';
const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });

const { RUN_URL, E2E_RESULT, CACHES_RESULT } = process.env;
if (!RUN_URL || !E2E_RESULT || !CACHES_RESULT) throw new Error('Set RUN_URL, E2E_RESULT and CACHES_RESULT.');

const failures = collectFailures(process.argv[2] ?? 'flake-results');
// Only a success counts as a clean night: a job that died may have left no results. Each such job is named. Only the
// e2e job writes results.
if (E2E_RESULT !== 'success' && !failures.length) {
  failures.push(`No failing test name was reported (e2e: ${E2E_RESULT})`);
}
if (CACHES_RESULT !== 'success') {
  failures.push(`The caches job did not pass, so PR runs may miss their caches (caches: ${CACHES_RESULT})`);
}
const list = failures.map((failure) => `- ${failure}`).join('\n');
const body = failures.length
  ? `The nightly flake hunt failed: ${RUN_URL}\n\nFailing tests:\n\n${list}\n`
  : `The last nightly flake hunt passed: ${RUN_URL}\n`;

const found = JSON.parse(gh(['issue', 'list', '--state', 'all', '--limit', '100', '--search', `in:title "${TITLE}"`,
  '--json', 'number,title,state,body']));
const issue = found.find((item) => item.title === TITLE);

if (!issue) {
  if (failures.length) gh(['issue', 'create', '--title', TITLE, '--body-file', '-'], body);
} else {
  // A closed issue was dealt with, so whatever fails now is news.
  const closed = issue.state === 'CLOSED';
  const comment = closed && !failures.length ? '' : changeComment(closed ? '' : issue.body, list, RUN_URL);
  const number = String(issue.number);
  if (closed && failures.length) gh(['issue', 'reopen', number]);
  // The comment goes first: if the edit after it fails, the next run repeats the comment instead of losing it.
  if (comment) gh(['issue', 'comment', number, '--body-file', '-'], comment);
  if (!closed || failures.length) gh(['issue', 'edit', number, '--body-file', '-'], body);
}
