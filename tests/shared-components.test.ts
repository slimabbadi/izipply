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
  'src/ui/skeleton.css': ['skeleton', 'skeleton-row', 'skeleton-stack', 'skeleton-card'],
  'src/ui/sidebar.css': ['sidebar', 'nav-group', 'nav-label', 'badge'],
};

const root = join(import.meta.dirname, '..');
const ALL_SHARED_CLASSES = [...new Set(Object.values(SHARED_COMPONENTS).flat())];

/** Selectors of every rule, including nested rules and rules in @media / @supports / @layer blocks. */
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
  const resolve = (parents: string[] | null, prelude: string): string[] => {
    const children = splitList(prelude);
    if (!parents) return children;
    return parents.flatMap((parent) => children.map((child) =>
      child.includes('&') ? child.replaceAll('&', parent) : `${parent} ${child}`));
  };
  const read = (end: number, parent: string[] | null) => {
    while (at < end) {
      while (at < end && /[\s;]/.test(source[at]!)) at++;
      if (at >= end) return;
      if (source[at] === '}') {
        at++;
        return;
      }
      let prelude = '';
      let quote = '';
      let depth = 0;
      while (at < end && (quote || depth > 0 || (source[at] !== '{' && source[at] !== ';' && source[at] !== '}'))) {
        const ch = source[at]!;
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(' || ch === '[') {
          depth++;
        } else if (ch === ')' || ch === ']') {
          depth--;
        }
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
        const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
        if (name && ['media', 'supports', 'layer', 'container', 'document', 'scope'].includes(name)) read(end, parent);
        else skipBlock(end);
      } else {
        const resolved = resolve(parent, prelude);
        selectors.push(...resolved);
        read(end, resolved);
      }
    }
  };
  read(source.length, null);
  return selectors;
}

/** The first compound of a selector: the element the rule styles, not a contextual ancestor. */
function firstCompound(selector: string): string {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (depth === 0 && /[\s>+~]/.test(ch)) {
      return selector.slice(0, i);
    }
  }
  return selector;
}

/** The last compound of a selector: the element an inner :is()/:where()/:global() argument matches. */
function lastCompound(selector: string): string {
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (depth === 0 && /[\s>+~]/.test(ch)) {
      start = i + 1;
    }
  }
  return selector.slice(start);
}

function matchingParen(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Splits a selector list on top-level commas, keeping functional pseudo-class arguments together. */
function splitSelectorList(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (const ch of text) {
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
}

/**
 * Classes in a compound selector, including :is()/:where() arguments but not :not()/:has().
 * In a CSS module only :global() classes are global definitions; local classes are scoped.
 */
function compoundClasses(compound: string, moduleMode: boolean, global = false): string[] {
  const classes: string[] = [];
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      while (++i < compound.length && compound[i] !== quote) { /* skip string */ }
      continue;
    }
    if (ch === '[') {
      let depth = 1;
      while (++i < compound.length && depth > 0) {
        if (compound[i] === '[') depth++;
        else if (compound[i] === ']') depth--;
      }
      continue;
    }
    if (ch === '.') {
      let name = '';
      while (++i < compound.length && /[A-Za-z0-9_-]/.test(compound[i]!)) name += compound[i];
      i--;
      if (name && (!moduleMode || global)) classes.push(name);
      continue;
    }
    if (ch === ':') {
      let doubleColon = false;
      if (compound[i + 1] === ':') {
        doubleColon = true;
        i++;
      }
      let name = '';
      while (++i < compound.length && /[A-Za-z0-9_-]/.test(compound[i]!)) name += compound[i];
      i--;
      if (!doubleColon && compound[i + 1] === '(') {
        const close = matchingParen(compound, i + 1);
        const args = compound.slice(i + 2, close);
        const lower = name.toLowerCase();
        if (lower === 'global') {
          for (const part of splitSelectorList(args)) {
            classes.push(...compoundClasses(lastCompound(part), moduleMode, true));
          }
        } else if (['is', 'where', 'matches', '-webkit-any', '-moz-any'].includes(lower)) {
          for (const part of splitSelectorList(args)) {
            classes.push(...compoundClasses(lastCompound(part), moduleMode, global));
          }
        }
        i = close;
      }
      continue;
    }
  }
  return classes;
}

/** Shared classes in the selector's subject compound, so contextual ancestors are allowed. */
function subjectClasses(selector: string, moduleMode: boolean): string[] {
  return compoundClasses(firstCompound(selector), moduleMode);
}

/** Shared classes defined in more than one stylesheet, with the files that define each. */
export function duplicateSharedSelectors(files: Record<string, string>, sharedClasses: string[] = ALL_SHARED_CLASSES): string[] {
  const owners = new Map<string, Set<string>>();
  for (const [file, css] of Object.entries(files)) {
    const moduleMode = file.endsWith('.module.css');
    for (const selector of selectorsIn(css)) {
      for (const name of subjectClasses(selector, moduleMode)) {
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
    const paths = globSync(['src/**/*.css', 'web/**/*.css']);
    expect(paths.length).toBeGreaterThan(10);
    const files = Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]));
    expect(duplicateSharedSelectors(files)).toEqual([]);
  });

  it('keeps each shared component in its own stylesheet and imports it where both apps render it', () => {
    for (const file of Object.keys(SHARED_COMPONENTS)) expect(readFileSync(join(root, file), 'utf8').length, file).toBeGreaterThan(0);
    // The web app imports every stylesheet from one entry, web/app/app.css, into cascade layers.
    const web = readFileSync(join(root, 'web/app/app.css'), 'utf8');
    const dashboard = readFileSync(join(root, 'src/entrypoints/dashboard/main.tsx'), 'utf8');
    const popup = readFileSync(join(root, 'src/entrypoints/popup/main.tsx'), 'utf8');
    for (const file of Object.keys(SHARED_COMPONENTS)) {
      const extension = file.replace(/^src\//, '@/');
      expect(web, file).toContain(`@import '../../${file}' layer(legacy);`);
      expect(dashboard, file).toContain(extension);
    }
    for (const file of ['src/ui/btn.css', 'src/ui/status-select.css']) {
      expect(popup, file).toContain(file.replace(/^src\//, '@/'));
    }
  });

  it('accepts contextual overrides and rejects duplicated component definitions from fixtures', () => {
    expect(duplicateSharedSelectors(fixture('valid'))).toEqual([]);
    for (const dir of ['invalid', 'invalid-is', 'invalid-where', 'invalid-global', 'invalid-nesting']) {
      const files = Object.keys(fixture(dir)).map((file) => file.split('/').pop()!);
      expect(duplicateSharedSelectors(fixture(dir)), dir).toEqual([
        `.btn is defined in ${files.map((file) => `${dir}/${file}`).sort().join(', ')}`,
      ]);
    }
  });
});
