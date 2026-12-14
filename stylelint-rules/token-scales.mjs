// Shape, type and depth values that have a scale in DESIGN.md: radii and shadows have tokens, font sizes and z-index
// have a short list. Each rule is one plugin so a file can switch one off with a reason. Spacing has no token scale
// (DESIGN.md names a 4px rhythm, nothing more), so nothing here checks it.
import stylelint from 'stylelint';
import valueParser from 'postcss-value-parser';
import { dimension, isVar, splitCommas } from './util.mjs';

const { createPlugin, utils: { report, ruleMessages, validateOptions } } = stylelint;
const url = (anchor) => ({ url: `https://github.com/slimabbadi/jobfill/blob/master/DESIGN.md#${anchor}` });
const CSS_WIDE = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const stringsOf = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

function plugin(name, meta, check, optionsValid) {
  const ruleName = `izipply/${name}`;
  const messages = ruleMessages(ruleName, { bad: (what) => what });
  const rule = (primary) => (root, result) => {
    if (!validateOptions(result, ruleName, { actual: primary, possible: optionsValid })) return;
    root.walkDecls((decl) => {
      for (const { word, message } of check(decl, primary)) report({ ruleName, result, node: decl, word, message: messages.bad(message) });
    });
  };
  rule.ruleName = ruleName;
  rule.messages = messages;
  rule.meta = meta;
  return createPlugin(ruleName, rule);
}

// --- radius ----------------------------------------------------------------------------------------------------
// Corners take a --radius token (or the site's --iz-radius twin). 0, 50% (dots), 99px (pills) and CSS-wide keywords
// are shapes, not sizes. Primary option: extra literal values to allow in this file.
const RADIUS_PROP = /^border(-(top|bottom)-(left|right)|-(start|end)-(start|end))?-radius$/;
const RADIUS_TOKEN = /^--(iz-)?radius(-[a-z]+)?$/;
const SHAPES = new Set(['0', '50%', '100%', '99px', 'inherit']);

export const radiusToken = plugin('radius-token', url('shape-and-icons'), (decl, extra) => {
  if (!RADIUS_PROP.test(decl.prop)) return [];
  const allowed = new Set([...SHAPES, ...CSS_WIDE, ...(Array.isArray(extra) ? extra : [])]);
  const problems = [];
  const check = (node) => {
    if (node.type === 'function') {
      if (node.value.toLowerCase() === 'var') {
        if (!RADIUS_TOKEN.test(node.nodes[0]?.value ?? '')) {
          problems.push({ word: valueParser.stringify(node), message: `Unexpected radius "${valueParser.stringify(node)}": use var(--radius-xxs | -xs | -s | --radius | -l).` });
        }
        // A fallback is rendered when the token is absent, so it has to obey the radius rule too.
        const comma = node.nodes.findIndex((child) => child.type === 'div' && child.value === ',');
        if (comma >= 0) for (const child of node.nodes.slice(comma + 1)) check(child);
        return;
      }
      problems.push({ word: valueParser.stringify(node), message: `Unexpected radius "${valueParser.stringify(node)}": use var(--radius-xxs | -xs | -s | --radius | -l).` });
      return;
    }
    if (node.type === 'word' && !allowed.has(node.value)) problems.push({ word: node.value, message: `Unexpected radius "${node.value}": use var(--radius-xxs | -xs | -s | --radius | -l), or 50% / 99px for a shape.` });
  };
  for (const node of valueParser(decl.value).nodes) check(node);
  return problems;
}, (value) => value === true || stringsOf(value));

// --- shadow ----------------------------------------------------------------------------------------------------
// A shadow with a blur lifts something off the page, and DESIGN.md names the only ones: pop, card lift and the accent
// halo, all tokens. A ring (blur 0, as in `0 0 0 3px var(--accent-soft)`) is a border by another name and stays free.
export const shadowToken = plugin('shadow-token', url('elevation-and-depth'), (decl) => {
  if (decl.prop !== 'box-shadow') return [];
  const problems = [];
  const checkValue = (value) => {
    for (const layer of splitCommas(valueParser(value).nodes)) {
      const parts = layer.filter((node) => node.type !== 'space');
      if (parts.length === 1 && isVar(parts[0])) {
        const comma = parts[0].nodes.findIndex((child) => child.type === 'div' && child.value === ',');
        if (comma >= 0) checkValue(valueParser.stringify(parts[0].nodes.slice(comma + 1)).trim());
        continue;
      }
      if (parts.length === 1 && (parts[0].value === 'none' || CSS_WIDE.has(parts[0].value))) continue;
      const lengths = parts.filter((node) => node.type === 'word').map((node) => dimension(node.value)).filter(Boolean);
      if (lengths[2] && lengths[2].number !== 0) {
        const text = valueParser.stringify(layer).trim();
        problems.push({ word: text, message: `Unexpected blurred shadow "${text}": use var(--shadow-pop), var(--shadow-lift) or var(--shadow-accent).` });
      }
    }
  };
  checkValue(decl.value);
  return problems;
}, (value) => value === true);

// --- font size -------------------------------------------------------------------------------------------------
// Primary option: { sizes: px values on the type scale, fluid: allow clamp()/calc()/min()/max() }. Relative units,
// keywords and var() pass. The `font` shorthand's size is checked too.
const SIZE_PROPS = new Set(['font-size', 'font']);
const FLUID = new Set(['clamp', 'calc', 'min', 'max']);
const FONT_KEYWORDS = new Set(['xx-small', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'smaller', 'larger', ...CSS_WIDE]);

export const fontSizeScale = plugin('font-size-scale', url('typography'), (decl, options) => {
  if (!SIZE_PROPS.has(decl.prop)) return [];
  const sizes = new Set(options.sizes);
  const nodes = valueParser(decl.value).nodes.filter((node) => node.type !== 'space');
  let size;
  if (decl.prop === 'font-size') size = nodes[0];
  else {
    // font: [style weight ...] size[/line-height] family. The size is the first dimension, or the word before `/`.
    size = nodes.find((node, i) => node.type === 'function' && FLUID.has(node.value.toLowerCase()) ? true : node.type === 'word' && (nodes[i + 1]?.type === 'div' && nodes[i + 1].value === '/' || /^[\d.]+[a-z%]+$/i.test(node.value)));
  }
  if (!size) return [];
  if (size.type === 'function') {
    const name = size.value.toLowerCase();
    if (name === 'var') return [];
    if (FLUID.has(name) && options.fluid) return [];
    return [{ word: valueParser.stringify(size), message: `Unexpected font size "${valueParser.stringify(size)}": fluid sizes belong to the public pages.` }];
  }
  if (FONT_KEYWORDS.has(size.value)) return [];
  const parsed = dimension(size.value);
  if (!parsed) return [];
  // Relative units follow the element, so they are not on a fixed scale. rem and pt are absolute: compare their px value.
  if (parsed.unit === 'em' || parsed.unit === '%') return [];
  if (parsed.unit === '' && parsed.number === 0) return [];
  const PX_PER = { px: 1, rem: 16, pt: 96 / 72 };
  if (!(parsed.unit in PX_PER)) return [{ word: size.value, message: `Unexpected font size unit in "${size.value}": use px, rem, pt, em or %.` }];
  if (sizes.has(parsed.number * PX_PER[parsed.unit])) return [];
  return [{ word: size.value, message: `Unexpected font size "${size.value}": the scale is ${[...sizes].join(', ')}px (DESIGN.md Typography).` }];
}, (value) => value && typeof value === 'object' && Array.isArray(value.sizes) && value.sizes.every((n) => typeof n === 'number'));

// --- z-index ---------------------------------------------------------------------------------------------------
// There is no layer token, only a small stack: the highest layer is the drawer scrim. Primary option: the highest integer.
export const zIndexScale = plugin('z-index-scale', url('elevation-and-depth'), (decl, max) => {
  if (decl.prop !== 'z-index') return [];
  const value = decl.value.trim();
  if (value === 'auto' || CSS_WIDE.has(value) || value.startsWith('var(')) return [];
  const n = /^-?\d+$/.test(value) ? Number(value) : NaN;
  if (n >= -1 && n <= max) return [];
  return [{ word: value, message: `Unexpected z-index "${value}": use an integer from -1 to ${max}, or a var().` }];
}, (value) => Number.isInteger(value) && value > 0);
