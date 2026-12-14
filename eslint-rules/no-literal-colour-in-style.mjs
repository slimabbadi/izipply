// Colours come from the tokens in src/ui/tokens.css, so a theme change reaches every surface. An inline
// `style={{ color: '#f00' }}` skips them: this reports a literal colour (hex, rgb(), hsl(), a named colour...) in the
// values of a `style` object, and in SVG presentation attributes (`fill="#fff"`). `var(--token)`, `currentColor`,
// `transparent` and values that are computed (`statusColor(status)`) are fine. The check follows conditionals and
// `as` casts: style={{ color: hot ? '#f00' : 'var(--text)' }} is reported. Where a literal is the point (an image that
// cannot read CSS), disable with a reason:
//   // eslint-disable-next-line jobfill/no-literal-colour-in-style -- <why this cannot be a token>
import { rawColours } from '../stylelint-rules/colours.mjs';
import { keyName, staticString, unwrap } from './util.mjs';

const SVG_COLOUR_ATTRIBUTES = new Set(['fill', 'stroke', 'stopColor', 'floodColor', 'lightingColor']);
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The static strings a value can take: both branches of a conditional, both sides of `a || b`, `a ?? b`, `a && b`. */
function* staticValues(node) {
  const value = unwrap(node);
  if (!value) return;
  if (value.type === 'ConditionalExpression') {
    yield* staticValues(value.consequent);
    yield* staticValues(value.alternate);
  } else if (value.type === 'LogicalExpression') {
    yield* staticValues(value.left);
    yield* staticValues(value.right);
  } else {
    const text = staticString(value);
    if (text !== undefined) yield { text, node: value };
  }
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      literal: 'Unexpected literal colour "{{found}}": use a var(--token) from src/ui/tokens.css, or disable with a reason.',
    },
  },
  create(context) {
    const check = (valueNode, prop) => {
      for (const { text, node } of staticValues(valueNode)) {
        for (const found of rawColours(kebab(prop), text)) context.report({ node, messageId: 'literal', data: { found } });
      }
    };
    const checkObject = (object) => {
      const value = unwrap(object);
      if (value?.type === 'ConditionalExpression') {
        checkObject(value.consequent);
        checkObject(value.alternate);
      } else if (value?.type === 'LogicalExpression') {
        checkObject(value.left);
        checkObject(value.right);
      } else if (value?.type === 'ObjectExpression') {
        for (const property of value.properties) {
          if (property.type !== 'Property') continue;
          check(property.value, keyName(property) ?? 'color');
        }
      }
    };
    return {
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier') return;
        const { name } = node.name;
        if (name === 'style' && node.value?.type === 'JSXExpressionContainer') checkObject(node.value.expression);
        else if (SVG_COLOUR_ATTRIBUTES.has(name) && node.value) {
          check(node.value.type === 'JSXExpressionContainer' ? node.value.expression : node.value, name);
        }
      },
    };
  },
};
