// @vitest-environment node
import { runStylelintRule } from './stylelint-tester.mjs';

runStylelintRule('izipply/no-raw-colour', true, {
  valid: [
    'a { color: var(--text); }',
    'a { background: var(--bg-raised); border: 1px solid var(--line-strong); }',
    'a { color: transparent; border-color: currentColor; }',
    'a { background: color-mix(in srgb, var(--accent) 14%, transparent); }',
    'a { box-shadow: 0 0 0 3px var(--accent-soft); }',
    // Names of things that are not colours, and a colour word in a property that takes none.
    'a { animation: red 1s; grid-area: tan; font-family: "Geist Variable", sans-serif; content: "red"; }',
    'a { transition: border-color 120ms, background-color 120ms; }',
    'a { background: url(#fff) no-repeat; }',
    'a { --card-shadow: var(--shadow-pop); }',
  ],
  invalid: [
    ['a { color: #fff; }', ['#fff']],
    ['a { color: #F9F9FA; }', ['#F9F9FA']],
    ['a { color: #f9f9faee; }', ['#f9f9faee']],
    ['a { background: rgb(255 255 255 / 0.02); }', ['rgb(255 255 255 / 0.02)']],
    ['a { background: rgba(0, 0, 0, .5); }', ['rgba(0, 0, 0, .5)']],
    ['a { color: hsl(180 50% 50%); }', ['hsl(180 50% 50%)']],
    ['a { color: oklch(0.8 0.1 180); }', ['oklch(0.8 0.1 180)']],
    ['a { color: red; }', ['red']],
    ['a { background: White; }', ['White']],
    ['a { border: 1px solid rebeccapurple; }', ['rebeccapurple']],
    // A literal hidden inside a token function or a fallback is still a literal.
    ['a { background: color-mix(in srgb, #56ceb7 14%, transparent); }', ['#56ceb7']],
    ['a { color: var(--text, #fff); }', ['#fff']],
    ['a { background: linear-gradient(to right, black, transparent); }', ['black']],
    // Every layer of a shadow, every declaration in a keyframe, and custom properties.
    ['a { box-shadow: 0 0 0 1px rgb(0 0 0 / 0.5), inset 0 0 0 1px #fff; }', ['rgb(0 0 0 / 0.5)', '#fff']],
    ['@keyframes k { from { border-color: #f00; } }', ['#f00']],
    ['a { --surface: #141318; }', ['#141318']],
    ['a { --tint: white; }', ['white']],
  ],
});
