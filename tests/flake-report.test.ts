// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeComment, collectFailures, playwrightFailures, vitestFailures } from '../scripts/flake-report.mjs';

describe('flake-report failure extraction', () => {
  const root = '/repo';

  it('lists failing Vitest tests by file and name, and a suite that failed without an assertion', () => {
    const report = {
      testResults: [
        {
          name: `${root}/web/tests/data.test.ts`,
          status: 'failed',
          assertionResults: [
            { fullName: 'data counts jobs', status: 'failed' },
            { fullName: 'data counts emails', status: 'passed' },
          ],
        },
        {
          name: `${root}/tests/store.test.ts`,
          status: 'failed',
          assertionResults: [],
        },
      ],
    };
    expect(vitestFailures(report, root)).toEqual([
      'web/tests/data.test.ts › data counts jobs',
      'tests/store.test.ts › (suite failed)',
    ]);
  });

  it('lists failing Playwright tests with their describe titles, skipping file-wrapped suite titles', () => {
    const report = {
      suites: [
        {
          title: 'analytics.spec.ts',
          file: 'analytics.spec.ts',
          specs: [{ title: 'shows totals', ok: true, file: 'analytics.spec.ts' }],
          suites: [
            {
              title: 'charts',
              file: 'analytics.spec.ts',
              specs: [
                { title: 'draws bars', ok: false, file: 'analytics.spec.ts' },
                { title: 'draws lines', ok: false, file: 'analytics.spec.ts' },
              ],
            },
          ],
        },
      ],
    };
    expect(playwrightFailures(report, root)).toEqual([
      'analytics.spec.ts › charts › draws bars',
      'analytics.spec.ts › charts › draws lines',
    ]);
  });

  it('collects unique failures from both reporter shapes, and flags unreadable reports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flake-report-'));
    try {
      mkdirSync(join(dir, 'unit'));
      writeFileSync(join(dir, 'unit', 'run-1.json'), JSON.stringify({
        testResults: [{ name: `${root}/tests/a.test.ts`, status: 'failed', assertionResults: [{ fullName: 'flaky', status: 'failed' }] }],
      }));
      writeFileSync(join(dir, 'unit', 'run-2.json'), JSON.stringify({
        testResults: [{ name: `${root}/tests/a.test.ts`, status: 'failed', assertionResults: [{ fullName: 'flaky', status: 'failed' }] }],
      }));
      writeFileSync(join(dir, 'e2e-1.json'), JSON.stringify({
        suites: [{ title: 'b.spec.ts', file: 'b.spec.ts', specs: [{ title: 'times out', ok: false, file: 'b.spec.ts' }], suites: [] }],
      }));
      writeFileSync(join(dir, 'broken.json'), '{');
      expect(collectFailures(dir, root)).toEqual([
        'broken.json (unreadable test report)',
        'b.spec.ts › times out — flaky (pass 1, position 1)',
        'tests/a.test.ts › flaky — fails every pass (pass 1, position 1; pass 2, position 1)',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('labels a test that fails in a different pass as flaky and includes both pass numbers and positions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flake-report-'));
    try {
      for (const [file, position] of [['e2e-1.json', 3], ['e2e-2.json', 5]] as const) {
        const specs = Array.from({ length: position }, (_, index) => ({
          title: index + 1 === position ? 'sometimes fails' : `test ${index + 1}`,
          ok: index + 1 !== position,
          file: 'flaky.spec.ts',
        }));
        writeFileSync(join(dir, file), JSON.stringify({
          suites: [{ title: 'flaky.spec.ts', file: 'flaky.spec.ts', specs, suites: [] }],
        }));
      }
      writeFileSync(join(dir, 'e2e-3.json'), JSON.stringify({
        suites: [{ title: 'flaky.spec.ts', file: 'flaky.spec.ts', specs: [{ title: 'sometimes fails', ok: true, file: 'flaky.spec.ts' }], suites: [] }],
      }));
      expect(collectFailures(dir, root)).toEqual([
        'flaky.spec.ts › sometimes fails — flaky (pass 1, position 3; pass 2, position 5)',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('labels a test that fails in every pass, and a single failure as flaky rather than order-dependent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flake-report-'));
    try {
      for (const pass of [1, 2, 3]) {
        writeFileSync(join(dir, `e2e-${pass}.json`), JSON.stringify({
          suites: [{
            title: 'order.spec.ts',
            file: 'order.spec.ts',
            specs: [
              { title: 'depends on prior test', ok: false, file: 'order.spec.ts' },
              { title: 'once', ok: pass !== 1, file: 'order.spec.ts' },
            ],
            suites: [],
          }],
        }));
      }
      expect(collectFailures(dir, root)).toEqual([
        'order.spec.ts › depends on prior test — fails every pass (pass 1, position 1; pass 2, position 1; pass 3, position 1)',
        'order.spec.ts › once — flaky (pass 1, position 2)',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const RUN = 'https://example.com/runs/2';
const always = '- a.spec.ts › saves — fails every pass (pass 1, position 4; pass 2, position 4)';
const flaky = '- b.spec.ts › loads — flaky (pass 2, position 9)';

describe('the comment about changed failures', () => {
  it('stays silent when the same tests fail the same way in other passes and positions', () => {
    expect(changeComment(`Failing tests:\n\n${flaky}\n`, '- b.spec.ts › loads — flaky (pass 1, position 3)', RUN)).toBe('');
  });

  it('separates a test that fails every pass from a flaky one, and names what left the list', () => {
    const comment = changeComment('- old.spec.ts › gone — flaky (pass 1, position 1)', `${always}\n${flaky}`, RUN);
    expect(comment).toBe([
      `The failing tests changed: ${RUN}`,
      '', '**Fails every pass**', '', '- a.spec.ts › saves',
      '', '**Flaky**', '', '- b.spec.ts › loads',
      '', '**No longer listed (passed, or did not run)**', '', '- old.spec.ts › gone',
      '', 'Failing now: 2. The full list is in the issue description.', '',
    ].join('\n'));
  });

  it('speaks up when a flaky test starts to fail every pass', () => {
    const comment = changeComment(flaky, flaky.replace('flaky (', 'fails every pass ('), RUN);
    expect(comment).toContain('**Fails every pass**\n\n- b.spec.ts › loads (was: flaky)');
  });

  it('reads a body GitHub returns with Windows line endings', () => {
    expect(changeComment(`Failing tests:\r\n\r\n${flaky}\r\n`, flaky, RUN)).toBe('');
  });
});

describe('updating the flaky tests issue', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'flake-issue-'));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'results'));
    const gh = join(dir, 'bin/gh');
    writeFileSync(gh, '#!/bin/sh\nif [ "$2" = list ]; then cat "$DIR/issues"; exit 0; fi\necho "$2 $3" >> "$DIR/calls"\ncase "$*" in *--body-file*) cat > "$DIR/$2.md";; esac\n');
    chmodSync(gh, 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const TITLE = 'Flaky tests found by the nightly run';
  function update(issues: object[], result: string, failing: boolean, caches = 'success') {
    writeFileSync(join(dir, 'calls'), '');
    writeFileSync(join(dir, 'issues'), JSON.stringify(issues));
    if (failing) {
      writeFileSync(join(dir, 'results/e2e-1.json'), JSON.stringify({
        suites: [{ title: 'b.spec.ts', file: 'b.spec.ts', specs: [{ title: 'loads', ok: false, file: 'b.spec.ts' }] }],
      }));
    }
    const run = spawnSync(process.execPath, ['scripts/flake-issue.mjs', join(dir, 'results')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, DIR: dir, RUN_URL: RUN, E2E_RESULT: result, CACHES_RESULT: caches },
    });
    expect(run.status, run.stderr).toBe(0);
    return readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').filter(Boolean);
  }
  const sent = (file: string) => readFileSync(join(dir, `${file}.md`), 'utf8');
  const issue = (state: string, body: string) => ({ number: 103, title: TITLE, state, body });

  it('comments before it edits when a new test fails, and only edits when nothing changed', () => {
    expect(update([issue('OPEN', always)], 'failure', true)).toEqual(['comment 103', 'edit 103']);
    expect(sent('comment')).toContain('- b.spec.ts › loads');
    expect(sent('edit')).toContain('- b.spec.ts › loads — flaky (pass 1, position 1)');
    expect(update([issue('OPEN', sent('edit'))], 'failure', true)).toEqual(['edit 103']);
  });

  it('says so when a clean night empties the list, then stays quiet', () => {
    expect(update([issue('OPEN', flaky)], 'success', false)).toEqual(['comment 103', 'edit 103']);
    expect(sent('comment')).toContain('Every test passed in every pass.');
    expect(update([issue('OPEN', sent('edit'))], 'success', false)).toEqual(['edit 103']);
    expect(update([issue('CLOSED', flaky)], 'success', false)).toEqual([]);
  });

  it.each(['failure', 'cancelled', 'skipped'])('does not call a night clean when the e2e job is %s without results', (result) => {
    expect(update([issue('OPEN', '')], result, false)).toEqual(['comment 103', 'edit 103']);
    expect(sent('comment')).toContain(`e2e: ${result}`);
    expect(sent('comment')).not.toContain('Every test passed');
  });

  it('names every job that failed without results, beside the tests that failed', () => {
    update([issue('OPEN', '')], 'failure', true, 'failure');
    expect(sent('edit')).toContain('- b.spec.ts › loads');
    expect(sent('edit')).toContain('- The caches job did not pass, so PR runs may miss their caches (caches: failure)');
    rmSync(join(dir, 'results/e2e-1.json'));
    update([issue('OPEN', '')], 'failure', false, 'cancelled');
    expect(sent('edit')).toContain('(e2e: failure)');
    expect(sent('edit')).toContain('(caches: cancelled)');
  });

  it('writes the list from master only, never after a cancel, and reads the result of every job it waits for', () => {
    const workflow = readFileSync('.github/workflows/flake-hunt.yml', 'utf8');
    const report = workflow.slice(workflow.indexOf('\n  report:\n'));
    expect(report).toContain("\n    if: ${{ !cancelled() && github.ref == 'refs/heads/master' }}\n");
    const needed = /\n {4}needs: \[(.+)\]\n/.exec(report)![1]!.split(', ');
    expect(needed).toEqual(['e2e', 'caches']);
    for (const job of needed) expect(report).toContain(`${job.toUpperCase()}_RESULT: \${{ needs.${job}.result }}`);
  });

  it('reopens a closed issue with a comment even when the same test failed before, and opens one when none exists', () => {
    expect(update([issue('CLOSED', '- b.spec.ts › loads — flaky (pass 1, position 1)')], 'failure', true))
      .toEqual(['reopen 103', 'comment 103', 'edit 103']);
    expect(update([{ ...issue('OPEN', ''), title: 'Something else' }], 'failure', true)).toEqual(['create --title']);
    expect(sent('create')).toContain('- b.spec.ts › loads');
  });
});
