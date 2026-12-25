// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { expect, test } from 'vitest';
import { lintConfig } from '../../eslint.config.mjs';

// The rule is a plugin's, so this checks our configuration of it: which files it covers, and that it reports the
// two shapes that made incoming mail slow. A .mjs path keeps the TypeScript project out of it.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)), overrideConfigFile: true, overrideConfig: lintConfig });
const rules = async (pattern, filePath = 'web/lib/example.mjs') => {
  const [result] = await eslint.lintText(`export const pattern = ${pattern};\n`, { filePath });
  return result.messages.map((message) => message.ruleId);
};

test.each([
  String.raw`/\s+(?:via|from)\s+.*$/i`,
  String.raw`/\bbei\s+(.+?)(?:[.!?|]|$)/i`,
  String.raw`new RegExp(String.raw${'`'}^([^/]{2,}?)\s*\/${'`'})`,
])('reports %s', async (pattern) => {
  expect(new Set(await rules(pattern))).toEqual(new Set(['regexp/no-super-linear-backtracking']));
});

test.each([
  String.raw`/ (?:via|from) .*$/i`,
  String.raw`/\bbei\s+(\S.*?)(?:[.!?|]|$)/i`,
])('allows %s', async (pattern) => {
  expect(await rules(pattern)).toEqual([]);
});

test('leaves test files alone, which match strings the repository wrote', async () => {
  expect(await rules(String.raw`/\s+(?:via|from)\s+.*$/i`, 'web/tests/example.mjs')).toEqual([]);
});
