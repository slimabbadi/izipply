// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

// A spec that imports base test skips the hydration wait in e2e/test.ts, so its first click or key press
// can land while Next is still streaming or React is still hydrating and be lost for the 15 s expect timeout.
describe('the e2e hydration guard', () => {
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
