// Reads the JSON reports written by .github/workflows/flake-hunt.yml and prints one Markdown list item per failing test.
// Usage: node scripts/flake-report.mjs [results-dir] [repo-root]
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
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

/** Failing tests and their 1-based execution position in a Vitest JSON report. */
export function vitestFailureDetails(report, root = process.cwd()) {
  const failures = [];
  let position = 0;
  for (const fileResult of report.testResults ?? []) {
    const file = displayPath(fileResult.name, root);
    const assertions = fileResult.assertionResults ?? [];
    const failed = [];
    for (const assertion of assertions) {
      position += 1;
      if (assertion.status !== 'failed') continue;
      const name = clean(assertion.fullName || [...(assertion.ancestorTitles ?? []), assertion.title].join(' '));
      const failure = [file, name].filter(Boolean).join(' › ');
      failed.push(failure);
      failures.push({ name: failure, position });
    }
    if (!failed.length && fileResult.status === 'failed') {
      position += 1;
      failures.push({ name: [file, '(suite failed)'].filter(Boolean).join(' › '), position });
    }
  }
  return failures;
}

/** Failing test names from a Vitest JSON report. */
export function vitestFailures(report, root = process.cwd()) {
  return vitestFailureDetails(report, root).map((failure) => failure.name);
}

/** Failing tests and their 1-based execution position in a Playwright JSON report. */
export function playwrightFailureDetails(report, root = process.cwd()) {
  const failures = [];
  let position = 0;
  const visit = (suite, parents) => {
    const suiteTitle = clean(suite.title);
    const suiteFile = clean(suite.file);
    // The top-level suite is the spec file itself; nested suites are describe() blocks.
    const titles = suiteTitle && suiteTitle !== suiteFile ? [...parents, suiteTitle] : parents;
    for (const spec of suite.specs ?? []) {
      position += 1;
      if (spec.ok !== false) continue;
      const file = displayPath(spec.file || suiteFile, root);
      const title = [...titles, clean(spec.title)].filter(Boolean).join(' › ');
      failures.push({ name: [file, title].filter(Boolean).join(' › '), position });
    }
    for (const child of suite.suites ?? []) visit(child, titles);
  };
  for (const suite of report.suites ?? []) visit(suite, []);
  return failures;
}

/** Failing test names from a Playwright JSON report. */
export function playwrightFailures(report, root = process.cwd()) {
  return playwrightFailureDetails(report, root).map((failure) => failure.name);
}

/** The pass number encoded in a report filename such as `e2e-2.json` or `unit-web-3.json`. */
function reportPass(name) {
  const match = /-(\d+)\.json$/.exec(basename(name));
  return match ? Number(match[1]) : null;
}

/**
 * `fails every pass` when a test failed in each of the run's `passCount` passes (broken, or order-dependent at a
 * fixed position), otherwise `flaky`. One run cannot tell order dependence from chance: compare pass and position
 * across nightly issues for that.
 */
export function classifyFailure(occurrences, passCount) {
  const passes = new Set(occurrences.map((occurrence) => occurrence.pass).filter((pass) => pass !== null));
  return passCount > 1 && passes.size >= passCount ? 'fails every pass' : 'flaky';
}

function formatFailure(name, occurrences, passCount) {
  const label = classifyFailure(occurrences, passCount);
  const seen = new Set();
  const details = [];
  for (const occurrence of [...occurrences].sort((a, b) => (a.pass ?? 0) - (b.pass ?? 0) || a.position - b.position)) {
    const pass = occurrence.pass === null ? 'pass unknown' : `pass ${occurrence.pass}`;
    const detail = `${pass}, position ${occurrence.position}`;
    if (seen.has(detail)) continue;
    seen.add(detail);
    details.push(detail);
  }
  return `${name} — ${label} (${details.join('; ')})`;
}

/** Unique failing test names and where they failed from every JSON report under `dir`, in file order. */
export function collectFailures(dir, root = process.cwd()) {
  const failures = new Map();
  const order = [];
  const files = existsSync(dir) ? globSync('**/*.json', { cwd: dir }).sort() : [];
  const passCount = new Set(files.map(reportPass).filter((pass) => pass !== null)).size;
  for (const name of files) {
    let report;
    try {
      report = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      order.push({ unreadable: `${name} (unreadable test report)` });
      continue;
    }
    const pass = reportPass(name);
    let entries = [];
    if (Array.isArray(report.testResults)) entries = vitestFailureDetails(report, root);
    else if (Array.isArray(report.suites)) entries = playwrightFailureDetails(report, root);
    for (const entry of entries) {
      if (!failures.has(entry.name)) {
        failures.set(entry.name, []);
        order.push({ name: entry.name });
      }
      failures.get(entry.name).push({ pass, position: entry.position });
    }
  }
  return order.map((item) => item.unreadable ?? formatFailure(item.name, failures.get(item.name), passCount));
}

const NO_NAMES = 'No failing test name was reported; the run failed before the tests produced results.';

/** Each list item in a report or issue body as a test name and its label; items that name no test have no label. */
export function parseFailures(markdown) {
  return new Map([...String(markdown).matchAll(/^- (.+?)\r?$/gm)].map(([, item]) => {
    const match = /^(.+) — (fails every pass|flaky) \(.*\)$/.exec(item);
    return match ? [match[1], match[2]] : [item, null];
  }));
}

/** What changed since the last nightly report, or '' when the same tests fail the same way. */
export function changeComment(previous, current, runUrl) {
  const before = parseFailures(previous);
  const now = parseFailures(current);
  const lines = [];
  const section = (title, names) => { if (names.length) lines.push('', `**${title}**`, '', ...names.map((name) => `- ${name}`)); };
  const changed = [...now].filter(([name, label]) => !before.has(name) || before.get(name) !== label);
  const describe = ([name]) => (before.has(name) ? `${name} (was: ${before.get(name) ?? 'no label'})` : name);
  section('Fails every pass', changed.filter(([, label]) => label === 'fails every pass').map(describe));
  section('Flaky', changed.filter(([, label]) => label === 'flaky').map(describe));
  section('Not a named test', changed.filter(([, label]) => label === null).map(describe));
  section('No longer listed (passed, or did not run)', [...before.keys()].filter((name) => !now.has(name)));
  if (!lines.length) return '';
  const total = now.size ? `Failing now: ${now.size}. The full list is in the issue description.` : 'Every test passed in every pass.';
  return [`The failing tests changed: ${runUrl}`, ...lines, '', total, ''].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir = 'flake-results', root = process.cwd()] = process.argv.slice(2);
  const failures = collectFailures(dir, root);
  for (const failure of failures.length ? failures : [NO_NAMES]) console.log(`- ${failure}`);
}
