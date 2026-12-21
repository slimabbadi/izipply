// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const siteFolder = resolve(__dirname, '../app/(site)/[locale]');

describe('the site motion rules', () => {
  const read = (name: string) => readFileSync(resolve(siteFolder, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const css = read('site.css');

  it.each(['site.css', 'landing.css'])('declares every animation in %s inside the no-preference block', (name) => {
    const css = read(name);
    const stack: string[] = [];
    let buffer = '';
    const outside: string[] = [];
    for (const ch of css) {
      if (ch === '{') {
        stack.push(buffer.trim());
        buffer = '';
      } else if (ch === '}') {
        stack.pop();
        buffer = '';
      } else if (ch === ';') {
        const declaration = buffer.trim();
        buffer = '';
        if (/^animation(?:-name)?\s*:/.test(declaration) && !declaration.startsWith('animation: none')) {
          const inNoPreference = stack.some((prelude) => prelude.startsWith('@media') && prelude.includes('prefers-reduced-motion: no-preference'));
          if (!inNoPreference) outside.push(declaration);
        }
      } else {
        buffer += ch;
      }
    }
    expect(outside, 'animation declarations must sit inside @media (prefers-reduced-motion: no-preference)').toEqual([]);
  });

  it('turns all motion off under reduce', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.site \*, \.site \*::before, \.site \*::after \{[^}]*transition: none !important;[^}]*animation: none !important;[^}]*\}/);
  });

  it('leaves no file importing the deleted demo components', () => {
    for (const name of ['demo-app.tsx', 'demo.ts', 'demo-parts.tsx', 'demo']) {
      expect(existsSync(resolve(siteFolder, name)), name).toBe(false);
    }
    for (const name of readdirSync(siteFolder).filter((file) => /\.(?:ts|tsx)$/.test(file))) {
      const source = readFileSync(resolve(siteFolder, name), 'utf8');
      expect(source, name).not.toMatch(/from ['"][^'"]*\/(?:demo|demo-app|demo-parts)['"]/);
    }
  });
});
