#!/usr/bin/env node
// Prints the PR template's acceptance criteria table for a GitHub issue, ready to paste into a PR.
//   node scripts/pr-criteria.mjs <issue-number>
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { issueCriteria } from './pr-guards.mjs';

const HEADER = ['| Criterion | Done | Where | Test |', '| --- | --- | --- | --- |'];

/** The table with one row per issue criterion, leaving Done, Where and Test empty. */
export function criteriaTable(issueBody) {
  const rows = issueCriteria(issueBody).map(({ text }) => `| ${text.replace(/(?<!\\)\|/g, '\\|')} |  |  |  |`);
  return [...HEADER, ...rows].join('\n');
}

function main() {
  const [number] = process.argv.slice(2);
  if (!number) {
    console.error('Usage: node scripts/pr-criteria.mjs <issue-number>');
    process.exitCode = 2;
    return;
  }
  const result = spawnSync('gh', ['issue', 'view', number, '--json', 'body'], { encoding: 'utf8' });
  if (result.error) {
    console.error(`Could not run gh: ${result.error.message}`);
    process.exitCode = 1;
    return;
  }
  if (result.status !== 0) {
    console.error(result.stderr.trim() || `gh issue view ${number} failed`);
    process.exitCode = 1;
    return;
  }
  let body;
  try {
    body = JSON.parse(result.stdout).body;
  } catch {
    console.error('gh issue view did not return JSON.');
    process.exitCode = 1;
    return;
  }
  console.log(criteriaTable(body ?? ''));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
