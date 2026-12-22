// On touch, `:hover` sticks after a tap and reads as a selected state. Hover styles go inside `@media (hover: hover)`,
// which a touch screen doesn't match (DESIGN.md Elevation and depth).
import stylelint from 'stylelint';

const { createPlugin, utils: { report, ruleMessages, validateOptions } } = stylelint;
const ruleName = 'izipply/guarded-hover';
const messages = ruleMessages(ruleName, { bad: (selector) => `Unexpected "${selector}" outside @media (hover: hover): on touch it stays on after a tap.` });

function guarded(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name.toLowerCase() === 'media' && /\(\s*(any-)?hover\s*:\s*hover\s*\)/i.test(parent.params)) return true;
  }
  return false;
}

const rule = (primary) => (root, result) => {
  if (!validateOptions(result, ruleName, { actual: primary, possible: [true] })) return;
  root.walkRules(/:hover\b/i, (node) => {
    if (!guarded(node)) report({ ruleName, result, node, word: ':hover', message: messages.bad(node.selector.replace(/\s+/g, ' ')) });
  });
};
rule.ruleName = ruleName;
rule.messages = messages;
rule.meta = { url: 'https://github.com/slimabbadi/jobfill/blob/master/DESIGN.md#elevation-and-depth' };

export default createPlugin(ruleName, rule);
