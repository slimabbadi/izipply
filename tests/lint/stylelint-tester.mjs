// RuleTester-style fixtures for the Stylelint rules in stylelint-rules/: `valid` snippets report nothing, `invalid`
// snippets report exactly the listed words, in order. Each snippet is its own vitest case.
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';
import plugins from '../../stylelint-rules/index.mjs';

/** Lints `code` with one rule and returns the offending words and, for a failing fixture, the full messages. */
async function lint(rule, options, code, disables = {}) {
  const { results } = await stylelint.lint({
    code,
    codeFilename: 'fixture.css',
    config: { plugins, rules: { [rule]: options }, ...disables },
  });
  const [result] = results;
  expect(result.parseErrors, 'the fixture must parse').toEqual([]);
  return result.warnings;
}

/** `invalid` entries are [code, [offending words]] or [code, [words], options]. */
export function runStylelintRule(rule, options, { valid, invalid, disables }) {
  describe(rule, () => {
    describe('valid', () => {
      for (const code of valid) {
        it(code.replaceAll('\n', ' ').slice(0, 90), async () => {
          expect((await lint(rule, options, code, disables)).map((w) => w.text)).toEqual([]);
        });
      }
    });
    describe('invalid', () => {
      for (const [code, words, own] of invalid) {
        it(code.replaceAll('\n', ' ').slice(0, 90), async () => {
          const warnings = await lint(rule, own ?? options, code, disables);
          expect(warnings.map((w) => w.rule)).toEqual(words.map(() => rule));
          words.forEach((word, i) => expect(warnings[i].text, `warning ${i}`).toContain(`"${word}"`.replace(/^"(--[\w-]+)"$/, 'var($1)')));
        });
      }
    });
  });
}
