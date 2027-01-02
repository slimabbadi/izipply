// Shared helpers for izipply's Stylelint rules. See stylelint.config.mjs for what each rule enforces and where.
import valueParser from 'postcss-value-parser';

export const parse = (value) => valueParser(value);

/** The top-level comma-separated groups of a parsed value, as arrays of nodes. */
export function splitCommas(nodes) {
  const groups = [[]];
  for (const node of nodes) {
    if (node.type === 'div' && node.value === ',') groups.push([]);
    else groups[groups.length - 1].push(node);
  }
  return groups;
}

/** `12.5px` -> { number: 12.5, unit: 'px' }; anything else -> undefined. */
export function dimension(word) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))([a-z%]*)$/i.exec(word);
  return match ? { number: Number(match[1]), unit: match[2].toLowerCase() } : undefined;
}

/** True for a `var(--name)` function node, whose name satisfies `test` when one is given. */
export function isVar(node, test) {
  if (node.type !== 'function' || node.value.toLowerCase() !== 'var') return false;
  const name = node.nodes[0]?.value ?? '';
  return test ? test(name) : true;
}
