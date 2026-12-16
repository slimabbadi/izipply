// Reads the JSON reports written by .github/workflows/flake-hunt.yml and prints one Markdown list item per failing test.
// Usage: node scripts/flake-report.mjs [results-dir] [repo-root]
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const displayPath = (file, root) => {
  if (!file) return '';
  const relativePath = relative(root, file);
  if (relativePath && !relativePath.startsWith('..') && !relativePath.startsWith(`..${sep}`)) {
    return relativePath.split(sep).join('/');
  }
  return String(file).split(sep).join('/');
};

/** Failing test names from a Vitest JSON report. */
export function vitestFailures(report, root = process.cwd()) {
  const failures = [];
  for (const fileResult of report.testResults ?? []) {
    const file = displayPath(fileResult.name, root);
    const failed = (fileResult.assertionResults ?? []).filter((assertion) => assertion.status === 'failed');
    for (const assertion of failed) {
      const name = clean(assertion.fullName || [...(assertion.ancestorTitles ?? []), assertion.title].join(' '));
      failures.push([file, name].filter(Boolean).join(' › '));
    }
    if (!failed.length && fileResult.status === 'failed') {
      failures.push([file, '(suite failed)'].filter(Boolean).join(' › '));
    }
  }
  return failures;
}

/** Failing test names from a Playwright JSON report. */
export function playwrightFailures(report, root = process.cwd()) {
  const failures = [];
  const visit = (suite, parents) => {
    const suiteTitle = clean(suite.title);
    const suiteFile = clean(suite.file);
    // The top-level suite is the spec file itself; nested suites are describe() blocks.
    const titles = suiteTitle && suiteTitle !== suiteFile ? [...parents, suiteTitle] : parents;
    for (const spec of suite.specs ?? []) {
      if (spec.ok !== false) continue;
      const file = displayPath(spec.file || suiteFile, root);
      const title = [...titles, clean(spec.title)].filter(Boolean).join(' › ');
      failures.push([file, title].filter(Boolean).join(' › '));
    }
    for (const child of suite.suites ?? []) visit(child, titles);
  };
  for (const suite of report.suites ?? []) visit(suite, []);
  return failures;
}

/** Unique failing test names from every JSON report under `dir`, in file order. */
export function collectFailures(dir, root = process.cwd()) {
  const failures = new Set();
  const files = existsSync(dir) ? globSync('**/*.json', { cwd: dir }).sort() : [];
  for (const name of files) {
    let report;
    try {
      report = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      failures.add(`${name} (unreadable test report)`);
      continue;
    }
    if (Array.isArray(report.testResults)) {
      for (const failure of vitestFailures(report, root)) failures.add(failure);
    } else if (Array.isArray(report.suites)) {
      for (const failure of playwrightFailures(report, root)) failures.add(failure);
    }
  }
  return [...failures];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir = 'flake-results', root = process.cwd()] = process.argv.slice(2);
  const failures = collectFailures(dir, root);
  if (!failures.length) {
    console.log('- No failing test name was reported; the run failed before the tests produced results.');
  } else {
    for (const failure of failures) console.log(`- ${failure}`);
  }
}
