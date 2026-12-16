// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectFailures, playwrightFailures, vitestFailures } from '../scripts/flake-report.mjs';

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
      writeFileSync(join(dir, 'e2e.json'), JSON.stringify({
        suites: [{ title: 'b.spec.ts', file: 'b.spec.ts', specs: [{ title: 'times out', ok: false, file: 'b.spec.ts' }], suites: [] }],
      }));
      writeFileSync(join(dir, 'broken.json'), '{');
      expect(collectFailures(dir, root)).toEqual([
        'broken.json (unreadable test report)',
        'b.spec.ts › times out',
        'tests/a.test.ts › flaky',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
