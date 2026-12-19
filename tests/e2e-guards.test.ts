// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isBuildFresh, webBuildHash, writeBuildStamp } from '../e2e/build-cache';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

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
