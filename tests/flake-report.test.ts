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
