// @vitest-environment node
import { runStylelintRule } from './stylelint-tester.mjs';

runStylelintRule('izipply/radius-token', true, {
  valid: [
    'a { border-radius: var(--radius-s); }',
    'a { border-radius: var(--radius-xxs) var(--radius-xxs) 0 0; }',
    'a { border-radius: 0 var(--radius-xxs) var(--radius-xxs) 0; }',
    'a { border-radius: var(--iz-radius-s); }',
    'a { border-top-left-radius: var(--radius); }',
    // Shapes rather than sizes.
    'a { border-radius: 50%; }',
    'a { border-radius: 99px; }',
    'a { border-radius: 0; }',
    'a { border-radius: inherit; }',
    'a { border-radius: var(--radius-s, var(--radius-l)); }',
    'a { border-radius: var(--radius-s, 50%); }',
    // Other properties are not radii.
    'a { width: 8px; padding: 6px; }',
  ],
  invalid: [
    ['a { border-radius: 6px; }', ['6px']],
    ['a { border-radius: 4px; }', ['4px']],
    ['a { border-radius: 0 4px 4px 0; }', ['4px', '4px']],
    ['a { border-top-left-radius: 12px; }', ['12px']],
    ['a { border-start-start-radius: 3px; }', ['3px']],
    ['a { border-radius: 1em; }', ['1em']],
    ['a { border-radius: var(--local-radius); }', ['var(--local-radius)']],
    ['a { border-radius: calc(var(--radius) - 2px); }', ['calc(var(--radius) - 2px)']],
    // Fallbacks render when the token is missing, so they obey the same rule.
    ['a { border-radius: var(--radius-s, 7px); }', ['7px']],
    ['a { border-radius: var(--radius-s, var(--local-radius)); }', ['var(--local-radius)']],
  ],
});

runStylelintRule('izipply/shadow-token', true, {
  valid: [
    'a { box-shadow: var(--shadow-pop); }',
    'a { box-shadow: var(--shadow-lift); }',
    'a { box-shadow: none; }',
    // A ring has no blur: it is a border by another name.
    'a { box-shadow: 0 0 0 3px var(--accent-soft); }',
    'a { box-shadow: 0 0 0 3px var(--bg-raised), 0 0 0 4px var(--line-strong); }',
    'a { box-shadow: inset 0 0 0 1px var(--line); }',
    'a { box-shadow: inset 4px 0 0 var(--accent); }',
    'a { box-shadow: var(--shadow-pop, 0 0 0 3px var(--accent-soft)); }',
    'a { text-shadow: 0 1px 2px var(--bg); }',
  ],
  invalid: [
    ['a { box-shadow: 0 4px 14px -6px var(--bg); }', ['0 4px 14px -6px var(--bg)']],
    ['a { box-shadow: 0 2px 8px var(--bg); }', ['0 2px 8px var(--bg)']],
    ['a { box-shadow: inset 0 0 12px var(--bg); }', ['inset 0 0 12px var(--bg)']],
    ['a { box-shadow: 0 0 0 1px var(--line), 0 10px 30px var(--bg); }', ['0 10px 30px var(--bg)']],
    ['a { box-shadow: var(--shadow-pop, 0 4px 14px var(--bg)); }', ['0 4px 14px var(--bg)']],
  ],
});

const sizes = { sizes: [12, 12.5, 13, 14], fluid: false };

runStylelintRule('izipply/font-size-scale', sizes, {
  valid: [
    'a { font-size: 13px; }',
    'a { font-size: 12.5px; }',
    'a { font-size: var(--size); }',
    'a { font-size: inherit; }',
    'a { font-size: 0.92em; }',
    'a { font-size: 100%; }',
    'a { font-size: 0.875rem; }',
    'a { font-size: 10.5pt; }',
    'a { font: inherit; }',
    'a { font: 500 12px/1 var(--mono); }',
    'a { font: 14px var(--font); }',
    'a { font: 500 0.75rem/1 var(--mono); }',
    // Weight and line-height are not sizes.
    'a { font-weight: 600; line-height: 21px; }',
  ],
  invalid: [
    ['a { font-size: 13.5px; }', ['13.5px']],
    ['a { font-size: 16px; }', ['16px']],
    ['a { font-size: 9px; }', ['9px']],
    ['a { font-size: 1rem; }', ['1rem']],
    ['a { font-size: 12pt; }', ['12pt']],
    ['a { font-size: 2vw; }', ['2vw']],
    ['a { font: 500 11px/1 var(--mono); }', ['11px']],
    ['a { font: italic 700 15px/1.4 Georgia; }', ['15px']],
    ['a { font: 500 1rem/1 var(--font); }', ['1rem']],
    ['a { font-size: clamp(30px, 7vw, 48px); }', ['clamp(30px, 7vw, 48px)']],
    ['a { font-size: calc(13px + 1px); }', ['calc(13px + 1px)']],
  ],
});

runStylelintRule('izipply/font-size-scale', { sizes: [13, 16], fluid: true }, {
  valid: [
    'a { font-size: 16px; }',
    'a { font-size: clamp(30px, 7vw, 48px); }',
    'a { font-size: calc(1rem + 2px); }',
  ],
  invalid: [
    ['a { font-size: 17px; }', ['17px']],
  ],
});

runStylelintRule('izipply/z-index-scale', 10, {
  valid: [
    'a { z-index: 1; }',
    'a { z-index: 10; }',
    'a { z-index: -1; }',
    'a { z-index: auto; }',
    'a { z-index: var(--layer); }',
  ],
  invalid: [
    ['a { z-index: 11; }', ['11']],
    ['a { z-index: 9999; }', ['9999']],
    ['a { z-index: -5; }', ['-5']],
    ['a { z-index: calc(var(--layer) + 1); }', ['calc(var(--layer) + 1)']],
    ['a { z-index: 2.5; }', ['2.5']],
  ],
});
