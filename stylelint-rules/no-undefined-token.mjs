// `var(--surface)` with no `--surface` defined anywhere renders as nothing, silently: no error, just a missing
// background. Agents invent token names that look right. This reports a `var(--name)` with no fallback when no
// stylesheet declares `--name` and no TypeScript sets it as an inline custom property (`'--s'`, `'--cols'`).
// A name defined on a page this repo does not own (a third-party stylesheet) takes a disable with a reason.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import stylelint from 'stylelint';
import valueParser from 'postcss-value-parser';

const ruleName = 'izipply/no-undefined-token';
const messages = stylelint.utils.ruleMessages(ruleName, {
  undefinedToken: (name) => `Unexpected var(${name}): nothing defines it. Use a token from src/ui/tokens.css or accents.css, or define it.`,
});

const root = join(import.meta.dirname, '..');
const SKIP = new Set(['node_modules', '.next', '.output', '.wxt', 'dist', '.wrangler', 'design-kit', 'output']);
let known;

/** Every custom property the repo declares in CSS or sets from TypeScript, read once per run. */
function knownNames() {
  if (known) return known;
  known = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name) || entry.name.startsWith('.next')) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(css|tsx?)$/.test(entry.name)) {
        const text = readFileSync(path, 'utf8');
        const pattern = entry.name.endsWith('.css') ? /(--[\w-]+)\s*:/g : /['"`](--[\w-]+)['"`]|(--[\w-]+)\s*:/g;
        for (const match of text.matchAll(pattern)) known.add(match[1] ?? match[2]);
      }
    }
  };
  for (const dir of ['src', 'web']) walk(join(root, dir));
  return known;
}

const rule = (primary, secondary) => (root_, result) => {
  if (!stylelint.utils.validateOptions(result, ruleName, { actual: primary }, { actual: secondary, possible: { defined: [(v) => typeof v === 'string'] }, optional: true })) return;
  const names = new Set(secondary?.defined ?? []);
  root_.walkDecls((decl) => { if (decl.prop.startsWith('--')) names.add(decl.prop); });
  const repo = secondary?.defined ? new Set() : knownNames();
  root_.walkDecls((decl) => {
    valueParser(decl.value).walk((node) => {
      if (node.type !== 'function' || node.value.toLowerCase() !== 'var') return;
      const name = node.nodes.find((n) => n.type === 'word' && n.value.startsWith('--'));
      if (!name) return;
      if (!names.has(name.value) && !repo.has(name.value)) {
        stylelint.utils.report({ ruleName, result, node: decl, word: name.value, message: messages.undefinedToken(name.value) });
      }
      // Keep walking so a var() inside the fallback is checked too.
      return undefined;
    });
  });
};
rule.ruleName = ruleName;
rule.messages = messages;
rule.meta = { url: 'https://github.com/slimabbadi/jobfill/blob/master/DESIGN.md#components' };

export default stylelint.createPlugin(ruleName, rule);
