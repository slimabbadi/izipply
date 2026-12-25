// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isBuildFresh, webBuildHash, writeBuildStamp } from '../e2e/build-cache';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const DAY = 86_400_000;
const ISO_DATE = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g;
const FIXED_DATE = /\/\/ e2e-fixed-date:\s*\S/;

/** ISO dates 60 days before today or later: those drift as the clock moves unless marked fixed. */
function dateBombs(source: string, today: string): string[] {
  const todayAt = Date.parse(`${today}T12:00:00Z`);
  const found: string[] = [];
  for (const [index, line] of source.split('\n').entries()) {
    if (FIXED_DATE.test(line)) continue;
    for (const [date] of line.matchAll(ISO_DATE)) {
      const at = Date.parse(`${date}T12:00:00Z`);
      if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) continue;
      if ((at - todayAt) / DAY >= -60) found.push(`${index + 1}: ${date}`);
    }
  }
  return found;
}

const berlinToday = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

describe('the e2e date guard', () => {
  it('no spec hardcodes a near or future date unless marked fixed', () => {
    const today = berlinToday();
    const specs = readdirSync(join(root, 'e2e')).filter((name) => name.endsWith('.spec.ts'));
    const offenders = specs.flatMap((name) => dateBombs(read(join('e2e', name)), today)
      .map((found) => `e2e/${name}:${found}`));
    expect(offenders).toEqual([]);
  });

  it('reports the file and line, and honours the fixed-date marker', () => {
    const source = [
      "await page.goto('/x?from=2019-01-01&to=2026-12-25');",
      "await page.getByLabel('When').fill('2026-12-20');",
      "await page.getByLabel('When').fill('2026-12-21'); // e2e-fixed-date: pins a December export",
    ].join('\n');
    expect(dateBombs(source, '2026-12-20')).toEqual(['1: 2026-12-25', '2: 2026-12-20']);
  });
});

// A spec that imports base test skips the hydration wait in e2e/test.ts, so its first click or key press
// can land while Next is still streaming or React is still hydrating and be lost for the 15 s expect timeout.
describe('the e2e hydration guard', () => {
  const appPageFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? appPageFiles(path) : entry.name === 'page.tsx' ? [path] : [];
  });
  const pagesMissingPageHydration = (pages: { path: string; source: string }[]) => pages
    .filter(({ source }) => !/<PageHydration\s*\/>/.test(source) || !/from ['"]@\/components\/hydration-mark['"]/.test(source))
    .map(({ path }) => path);

  it('every spec gets test from the hydration-aware fixture', () => {
    const specs = readdirSync(join(root, 'e2e')).filter((name) => name.endsWith('.spec.ts'));
    const offenders = specs.filter((name) => {
      const source = read(join('e2e', name));
      return [...source.matchAll(/import\s+(?!type\b)([^;]+?)\s+from\s+['"]@playwright\/test['"]/g)]
        .some((match) => /\b(?:test|baseTest)\b/.test(match[1]!));
    });
    expect(offenders).toEqual([]);
    expect(read('e2e/fixtures.ts')).toMatch(/from '\.\/test'/);
  });

  it('every page marks itself hydrated once React has run its effects', () => {
    expect(read('web/app/root-document.tsx')).toMatch(/<HydrationMark \/>/);
    expect(read('web/components/hydration-mark.tsx')).toMatch(/dataset\.hydrated = 'true'/);
  });

  it('every app page renders PageHydration so the document mark waits for that page, not just the shell', () => {
    const pages = appPageFiles(join(root, 'web/app/(app)')).map((path) => ({
      path: path.slice(root.length + 1),
      source: readFileSync(path, 'utf8'),
    }));
    expect(pages.length).toBeGreaterThan(5);
    expect(pagesMissingPageHydration(pages)).toEqual([]);
    // An invalid fixture: a page without the marker is reported instead of passing silently.
    expect(pagesMissingPageHydration([
      {
        path: 'web/app/(app)/(shell)/page.tsx',
        source: "import { PageHydration } from '@/components/hydration-mark';\nexport default function Page() { return <PageHydration />; }",
      },
      {
        path: 'web/app/(app)/(shell)/board/page.tsx',
        source: 'export default function Page() { return <main />; }',
      },
    ])).toEqual(['web/app/(app)/(shell)/board/page.tsx']);
  });

  it('the fixture waits for that mark before actions on server pages', () => {
    const fixture = read('e2e/test.ts');
    expect(fixture).toMatch(/waitForSelector\(HYDRATED/);
    expect(fixture).toMatch(/LOCATOR_ACTIONS/);
    expect(fixture).toMatch(/PAGE_ACTIONS/);
  });

  it('the fixture also waits before layout reads, which can measure a page still hidden under loading.tsx', () => {
    const actions = /const LOCATOR_ACTIONS = new Set\(\[([\s\S]*?)\]\)/.exec(read('e2e/test.ts'))?.[1] ?? '';
    for (const read of ['evaluate', 'evaluateAll', 'boundingBox']) expect(actions, read).toContain(`'${read}'`);
    const pageActions = /const PAGE_ACTIONS = new Set\(\[([\s\S]*?)\]\)/.exec(read('e2e/test.ts'))?.[1] ?? '';
    for (const read of ['evaluate', 'evaluateAll', 'evaluateHandle', 'boundingBox']) expect(pageActions, read).toContain(`'${read}'`);
  });
});

// Silence and elapsed time say nothing about the page: both pass on a slow run before the work has happened.
describe('the e2e waiting guard', () => {
  const blindWaits = (source: string) => source.split('\n')
    .flatMap((line, index) => (/networkidle|waitForTimeout\s*\(/.test(line) ? [`${index + 1}: ${line.trim()}`] : []));

  it('no spec waits for a quiet network or a fixed time', () => {
    const specs = readdirSync(join(root, 'e2e')).filter((name) => name.endsWith('.spec.ts'));
    const offenders = specs.flatMap((name) => blindWaits(read(join('e2e', name))).map((found) => `e2e/${name}:${found}`));
    expect(offenders).toEqual([]);
  });

  it('reports each form of both waits', () => {
    const source = [
      "await page.waitForLoadState('networkidle');",
      "await page.goto('/x', { waitUntil: 'networkidle' });",
      'await other.waitForTimeout(1_100);',
      'await expect(page.getByRole(\'status\')).toBeVisible();',
    ].join('\n');
    expect(blindWaits(source).map((found) => Number.parseInt(found, 10))).toEqual([1, 2, 3]);
  });
});

it('invalidates a cached web build when only a shared stylesheet changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'web-build-'));
  try {
    mkdirSync(join(dir, 'src/ui'), { recursive: true });
    const css = join(dir, 'src/ui/tokens.css');
    const stamp = join(dir, 'stamp');
    const build = join(dir, 'BUILD_ID');
    writeFileSync(build, 'existing');
    writeFileSync(css, ':root { color: red }');
    writeBuildStamp(stamp, webBuildHash(dir));
    expect(isBuildFresh(stamp, build, webBuildHash(dir))).toBe(true);
    writeFileSync(css, ':root { color: blue }');
    expect(isBuildFresh(stamp, build, webBuildHash(dir))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
