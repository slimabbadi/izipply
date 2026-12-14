// Colours come from the tokens in src/ui/tokens.css and src/ui/accents.css, so a theme change reaches every surface
// and the contrast tests in tests/accent.test.ts keep meaning something. This reports a hex value, a colour function
// (rgb, hsl, oklch, color(), ...) and a named colour (red, white, ...) in any declaration, custom properties
// included. `transparent`, `currentColor`, `var(--token)` and `color-mix()` over tokens are fine. The token files
// are ignored in stylelint.config.mjs; anywhere else, disable with a reason:
//   /* stylelint-disable-next-line izipply/no-raw-colour -- <why this one is not a token> */
import stylelint from 'stylelint';
import { rawColours } from './colours.mjs';

const ruleName = 'izipply/no-raw-colour';
const messages = stylelint.utils.ruleMessages(ruleName, {
  raw: (found) => `Unexpected raw colour "${found}": use a var(--token) from src/ui/tokens.css or accents.css, or disable with a reason.`,
});

const rule = (primary) => (root, result) => {
  if (!stylelint.utils.validateOptions(result, ruleName, { actual: primary })) return;
  root.walkDecls((decl) => {
    for (const found of rawColours(decl.prop, decl.value)) {
      stylelint.utils.report({ ruleName, result, node: decl, word: found, message: messages.raw(found) });
    }
  });
};
rule.ruleName = ruleName;
rule.messages = messages;
rule.meta = { url: 'https://github.com/slimabbadi/jobfill/blob/master/DESIGN.md#colors' };

export default stylelint.createPlugin(ruleName, rule);
