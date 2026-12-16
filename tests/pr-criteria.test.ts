// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { issueCriteria, openCriteria } from '../scripts/pr-guards.mjs';

const script = join(process.cwd(), 'scripts/pr-criteria.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'pr-criteria-'));
const bin = join(scratch, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$GH_ARGS"\n/bin/cat "$GH_BODY"\n');
chmodSync(join(bin, 'gh'), 0o755);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(body: string | null, args: string[] = ['19'], path = bin) {
  const ghBody = join(scratch, 'body.json');
  const ghArgs = join(scratch, 'args.txt');
  writeFileSync(ghBody, JSON.stringify({ body }));
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path}:${process.env.PATH}`, GH_BODY: ghBody, GH_ARGS: ghArgs },
  });
  return { ...result, ghArgs: spawnSync('/bin/cat', [ghArgs], { encoding: 'utf8' }).stdout };
}

const issue = [
  '## Goal',
  'Stop losing replies.',
  '',
  '## Acceptance criteria',
  '- [ ] Sync retries after a failure',
  '- [ ] The panel covers `role=combobox` widgets | and more',
  '  - [ ] Nested list item with `code`',
  '  - plain nested detail, not a criterion',
  '- [x] Already ticked in the issue',
  '* [ ] Star bullet with a \\| already escaped pipe',
  '<!-- - [ ] Hidden in a comment -->',
  '- not a checkbox',
].join('\n');

it('prints the PR template table from the issue, one row per criterion, escaping pipes for the guard', () => {
  const result = run(issue, ['19']);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe([
    '| Criterion | Done | Where | Test |',
    '| --- | --- | --- | --- |',
    '| Sync retries after a failure |  |  |  |',
    '| The panel covers `role=combobox` widgets \\| and more |  |  |  |',
    '| Nested list item with `code` |  |  |  |',
    '| Already ticked in the issue |  |  |  |',
    '| Star bullet with a \\| already escaped pipe |  |  |  |',
    '',
  ].join('\n'));
  expect(result.ghArgs).toBe('issue\nview\n19\n--json\nbody\n');
  // The unchecked rows are the issue's exact open criteria as the closing-keyword guard reads them.
  expect(issueCriteria(issue).filter((criterion) => !criterion.done).map((criterion) => criterion.text)).toEqual(openCriteria(issue));
});

it('prints only the empty table when the issue has no criteria', () => {
  const result = run('No checkboxes here.', ['20']);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe('| Criterion | Done | Where | Test |\n| --- | --- | --- | --- |\n');
  expect(run(null, ['21']).stdout).toBe('| Criterion | Done | Where | Test |\n| --- | --- | --- | --- |\n');
});

it('needs an issue number and reports a failed gh call', () => {
  expect(run(issue, []).status).toBe(2);
  const failing = join(scratch, 'failing-bin');
  mkdirSync(failing);
  writeFileSync(join(failing, 'gh'), '#!/bin/sh\necho "gh: Not Found" >&2\nexit 1\n');
  chmodSync(join(failing, 'gh'), 0o755);
  const failed = run(issue, ['404'], failing);
  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain('gh: Not Found');
});
