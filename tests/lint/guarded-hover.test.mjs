// @vitest-environment node
import { runStylelintRule } from './stylelint-tester.mjs';

runStylelintRule('izipply/guarded-hover', true, {
  valid: [
    '@media (hover: hover) { a:hover { color: var(--text); } }',
    '@media (min-width: 700px) and (hover: hover) { a:hover { color: var(--text); } }',
    '@media (any-hover: hover) { @media (min-width: 700px) { a:hover { color: var(--text); } } }',
    'a:focus-visible { color: var(--text); }',
    '.hover-card { color: var(--text); }',
  ],
  invalid: [
    ['a:hover { color: var(--text); }', ['a:hover']],
    ['a:focus,\na:hover { color: var(--text); }', ['a:focus, a:hover']],
    ['@media (min-width: 700px) { a:hover { color: var(--text); } }', ['a:hover']],
    ['@media (hover: none) { a:hover { color: var(--text); } }', ['a:hover']],
  ],
});
