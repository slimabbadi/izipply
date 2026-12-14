// @vitest-environment node
import { globSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Guard for the shared component layer: each primitive moved into src/ui/ must have one definition in CSS
// across the extension and the web app. A contextual override (`.popup-goal .btn`) is allowed; redefining the
// component itself (`.btn`, `.btn.primary`, `.btn:hover`) in another stylesheet is not.
export const SHARED_COMPONENTS: Record<string, string[]> = {
  'src/ui/btn.css': ['btn'],
  'src/ui/status-chip.css': ['status', 's-saved', 's-filled', 's-applied', 's-interviewing', 's-offer', 's-rejected', 's-withdrawn'],
  'src/ui/status-select.css': ['status-select'],
  'src/ui/setting.css': ['setting', 'setting-body', 'setting-foot'],
  'src/ui/stat.css': ['stats', 'stat', 'stat-link'],
  'src/ui/empty.css': ['empty'],
};

const root = join(import.meta.dirname, '..');
const ALL_SHARED_CLASSES = [...new Set(Object.values(SHARED_COMPONENTS).flat())];

/** Selectors of every rule, including rules nested in @media / @supports / @layer blocks. */
export function selectorsIn(css: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors: string[] = [];
  let at = 0;
  const skipBlock = (end: number) => {
    let depth = 1;
    while (at < end && depth > 0) {
      if (source[at] === '{') depth++;
      else if (source[at] === '}') depth--;
      at++;
    }
  };
  const splitList = (prelude: string) => {
    const parts: string[] = [];
    let current = '';
    let depth = 0;
    let quote = '';
    for (const ch of prelude) {
      if (quote) {
        current += ch;
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (ch === '(' || ch === '[') {
        depth++;
        current += ch;
      } else if (ch === ')' || ch === ']') {
        depth--;
        current += ch;
      } else if (ch === ',' && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  };
  const read = (end: number) => {
    while (at < end) {
      while (at < end && /[\s;]/.test(source[at]!)) at++;
      if (at >= end) return;
      if (source[at] === '}') {
        at++;
        return;
      }
      let prelude = '';
      let quote = '';
      while (at < end && (quote || (source[at] !== '{' && source[at] !== ';' && source[at] !== '}'))) {
        const ch = source[at]!;
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        prelude += ch;
        at++;
      }
      prelude = prelude.trim();
      if (at >= end) return;
      if (source[at] === ';') {
        at++;
        continue;
      }
      if (source[at] === '}') {
        at++;
        continue;
      }
      at++; // {
      if (prelude.startsWith('@')) {
        if (/^@(?:media|supports|layer|container|document)\b/i.test(prelude)) read(end);
        else skipBlock(end);
      } else {
        selectors.push(...splitList(prelude));
        skipBlock(end);
      }
    }
  };
  read(source.length);
  return selectors;
}

/** Class names in the selector's first compound: the element the rule styles, not a contextual ancestor. */
function subjectClasses(selector: string): string[] {
  let depth = 0;
  let end = selector.length;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && /[\s>+~]/.test(ch)) {
      end = i;
      break;
    }
  }
  const head = selector.slice(0, end).replace(/\([^)]*\)/g, '');
  return [...head.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]!);
}

/** Shared classes defined in more than one stylesheet, with the files that define each. */
export function duplicateSharedSelectors(files: Record<string, string>, sharedClasses: string[] = ALL_SHARED_CLASSES): string[] {
  const owners = new Map<string, Set<string>>();
  for (const [file, css] of Object.entries(files)) {
    for (const selector of selectorsIn(css)) {
      for (const name of subjectClasses(selector)) {
        if (!sharedClasses.includes(name)) continue;
        const set = owners.get(name) ?? new Set<string>();
        set.add(file);
        owners.set(name, set);
      }
    }
  }
  return [...owners]
    .filter(([, defined]) => defined.size > 1)
    .map(([name, defined]) => `.${name} is defined in ${[...defined].sort().join(', ')}`);
}

const fixtureDir = (name: string) => join(root, 'tests/fixtures/shared-css', name);
const fixture = (name: string) => Object.fromEntries(
  readdirSync(fixtureDir(name)).filter((file) => file.endsWith('.css'))
    .map((file) => [`${name}/${file}`, readFileSync(join(fixtureDir(name), file), 'utf8')]),
);

describe('shared component CSS has one definition', () => {
  it('finds no shared component selector defined in more than one stylesheet across src and web', () => {
    const paths = globSync(['src/**/*.css', 'web/**/*.css']).filter((path) => !path.endsWith('.module.css'));
    expect(paths.length).toBeGreaterThan(10);
    const files = Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]));
    expect(duplicateSharedSelectors(files)).toEqual([]);
  });

  it('keeps each shared component in its own stylesheet and imports it where both apps render it', () => {
    for (const file of Object.keys(SHARED_COMPONENTS)) expect(readFileSync(join(root, file), 'utf8').length, file).toBeGreaterThan(0);
    const web = readFileSync(join(root, 'web/app/root-document.tsx'), 'utf8');
    const dashboard = readFileSync(join(root, 'src/entrypoints/dashboard/main.tsx'), 'utf8');
    const popup = readFileSync(join(root, 'src/entrypoints/popup/main.tsx'), 'utf8');
    for (const file of Object.keys(SHARED_COMPONENTS)) {
      const specifier = file.replace(/^src\/ui\//, '@shared-ui/');
      const extension = file.replace(/^src\//, '@/');
      expect(web, file).toContain(specifier);
      expect(dashboard, file).toContain(extension);
    }
    for (const file of ['src/ui/btn.css', 'src/ui/status-select.css']) {
      expect(popup, file).toContain(file.replace(/^src\//, '@/'));
    }
  });

  it('accepts contextual overrides and rejects duplicated component definitions from fixtures', () => {
    expect(duplicateSharedSelectors(fixture('valid'))).toEqual([]);
    expect(duplicateSharedSelectors(fixture('invalid'))).toEqual([
      '.btn is defined in invalid/duplicate.css, invalid/shared.css',
    ]);
  });
});
