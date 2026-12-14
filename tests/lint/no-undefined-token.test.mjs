// @vitest-environment node
import { runStylelintRule } from './stylelint-tester.mjs';

// `defined` replaces the scan of the repo, so these fixtures do not depend on what the stylesheets happen to hold.
const defined = { defined: ['--bg', '--text', '--radius-s'] };

runStylelintRule('izipply/no-undefined-token', true, {
  valid: [
    'a { color: var(--text); }',
    'a { background: var(--bg); border-radius: var(--radius-s); }',
    // A fallback is the author saying the name may be absent.
    'a { color: var(--maybe, red); }',
    // Defined in the same file, whatever order they come in.
    'a { color: var(--mine); }\nb { --mine: 1px; }',
    'a { --mine: 1px; padding: var(--mine); }',
    'a { padding: 4px; }',
  ],
  invalid: [['a { color: var(--nope); }', ['--nope']]],
});

runStylelintRule('izipply/no-undefined-token', [true, defined], {
  valid: [
    'a { color: var(--text); background: var(--bg); }',
    'a { color: var(--maybe, red); }',
    'a { --mine: 1px; padding: var(--mine); }',
  ],
  invalid: [
    ['a { background: var(--surface); }', ['--surface']],
    ['a { color: var(--text-muted); }', ['--text-muted']],
    ['a { border: 1px solid var(--border); }', ['--border']],
    ['a { margin: calc(var(--gap) * 2); }', ['--gap']],
    ['a { box-shadow: 0 0 0 1px var(--ring), 0 0 0 3px var(--bg); }', ['--ring']],
  ],
});

// The real scan: a name the repo defines passes and an invented one fails.
runStylelintRule('izipply/no-undefined-token', true, {
  valid: ['a { color: var(--text-2); background: var(--bg-raised); border-radius: var(--radius-l); }'],
  invalid: [['a { color: var(--definitely-not-a-token); }', ['--definitely-not-a-token']]],
});
