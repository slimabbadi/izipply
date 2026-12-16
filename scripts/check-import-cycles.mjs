import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise } from 'dependency-cruiser';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));

export const BASELINE_FILE = 'scripts/import-cycles-baseline.txt';

/**
 * The extension and the web app each resolve `@/` against their own root, so they need separate
 * dependency-cruiser runs. Inbound is checked with the web app because it imports a web module.
 */
export const AREAS = [
  { name: 'src', dirs: ['src'], tsconfig: '.wxt/tsconfig.json' },
  { name: 'web and inbound', dirs: ['web', 'inbound'], tsconfig: 'web/tsconfig.json' },
];

// Build output and test directories are not part of the runtime import graph.
const EXCLUDED = /(^|\/)(node_modules|\.next[^/]*|dist|tests)(\/|$)/;

const NO_CIRCULAR = {
  name: 'no-circular',
  severity: 'error',
  from: {},
  to: { circular: true },
};

function formatCycle(entries) {
  const nodes = entries.map((entry) => entry.name.replaceAll('\\', '/'));
  if (nodes.length > 1 && nodes[0] === nodes[nodes.length - 1]) nodes.pop();
  const smallest = nodes.reduce((best, name, index) => (name < nodes[best] ? index : best), 0);
  return [...nodes.slice(smallest), ...nodes.slice(0, smallest)].join(' -> ');
}

/** Type-only imports vanish when compiled and do not load the other module at runtime. */
function isRuntimeCycle(violation) {
  return violation.cycle.every(
    (entry) => !(entry.dependencyTypes ?? []).some((type) => type === 'type-only' || type === 'type-import'),
  );
}

/** Cycles dependency-cruiser finds under `dirs`, as canonical `a -> b` lines relative to `baseDir`. */
export async function findImportCycles({ baseDir, dirs, tsconfig }) {
  const tsConfigFile = tsconfig ? resolve(baseDir, tsconfig) : undefined;
  const { output } = await cruise(
    dirs,
    {
      baseDir,
      validate: true,
      ruleSet: { forbidden: [NO_CIRCULAR] },
      outputType: 'json',
      doNotFollow: { path: 'node_modules' },
      exclude: { path: EXCLUDED },
      ...(tsConfigFile ? { tsConfig: { fileName: tsConfigFile } } : {}),
      // Read the TypeScript source so a value import counts even before compilation elides it;
      // type-only edges are filtered out below.
      tsPreCompilationDeps: true,
    },
    {},
    tsConfigFile ? { tsConfig: extractTSConfig(tsConfigFile) } : {},
  );
  const result = typeof output === 'string' ? JSON.parse(output) : output;
  const cycles = result.summary?.violations
    ?.filter(
      (violation) =>
        violation.rule?.name === NO_CIRCULAR.name && Array.isArray(violation.cycle) && isRuntimeCycle(violation),
    )
    .map((violation) => formatCycle(violation.cycle));
  if (!cycles) throw new Error('dependency-cruiser returned no violation summary');
  return [...new Set(cycles)].sort();
}

/** Reads a baseline of cycle lines; a missing file means no known cycles. */
export function readBaseline(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .sort();
}

/**
 * Finds cycles in the repo and compares them with the baseline. Returns every cycle and the
 * baseline problems: new cycles, and baseline lines whose cycle is gone.
 */
export async function checkImportCycles({
  repoRoot = defaultRepoRoot,
  areas = AREAS,
  baselineFile = join(repoRoot, BASELINE_FILE),
} = {}) {
  const cycles = [];
  for (const area of areas) {
    cycles.push(...(await findImportCycles({ baseDir: repoRoot, dirs: area.dirs, tsconfig: area.tsconfig })));
  }
  const actual = [...new Set(cycles)].sort();
  const baseline = readBaseline(baselineFile);
  const known = new Set(baseline);
  const current = new Set(actual);
  const problems = [
    ...actual.filter((cycle) => !known.has(cycle)).map((cycle) => `New circular import: ${cycle}`),
    ...baseline
      .filter((cycle) => !current.has(cycle))
      .map((cycle) => `Baseline cycle is gone; remove it from ${BASELINE_FILE}: ${cycle}`),
  ];
  return { cycles: actual, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { cycles, problems } = await checkImportCycles();
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
  } else {
    console.log(`No circular imports in src, web, inbound${cycles.length ? ` (${cycles.length} in baseline)` : ''}.`);
  }
}
