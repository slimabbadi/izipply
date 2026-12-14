// @vitest-environment node
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import rule from '../../eslint-rules/no-literal-colour-in-style.mjs';
import { errors } from './tester.mjs';

// The shared tester parses plain TypeScript; these fixtures are JSX.
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
});
const tsx = (code) => ({ code, filename: 'fixture.tsx' });
const literal = (code, count = 1) => ({ ...tsx(code), errors: errors('literal', count) });

tester.run('no-literal-colour-in-style', rule, {
  valid: [
    '<div style={{ color: "var(--text)" }} />',
    "<div style={{ background: 'var(--bg-raised)', borderColor: 'var(--line)' }} />",
    "<div style={{ color: 'currentColor', background: 'transparent' }} />",
    "<div style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)' }} />",
    // Computed values are the caller's business: statusColor() returns a token.
    '<span style={{ background: statusColor(status) }} />',
    "<li style={{ '--s': statusColor(h.status) } as CSSProperties} />",
    "<div style={{ '--cols': columns } as React.CSSProperties} />",
    // Sizes and layout have no colour in them.
    "<div style={{ width: 96, height: '100%', fontFamily: 'Geist', borderRadius: 5 }} />",
    "<span style={{ width: `${percent}%` }} />",
    // A named colour word in a property that takes none.
    "<div style={{ animationName: 'red', gridArea: 'tan' }} />",
    // A literal in a constant is not in a style prop; the constant's own file owns it.
    "const TEXT = '#f9f9fa'; <div style={{ color: TEXT }} />",
    '<svg><path fill="currentColor" stroke="none" /></svg>',
    "<svg><path fill={'var(--accent)'} /></svg>",
    // Not a style prop.
    "<Swatch color=\"#fff\" label='red' />",
    "<div data-style={{ color: '#fff' }} />",
  ].map(tsx),
  invalid: [
    literal("<div style={{ color: '#fff' }} />"),
    literal("<div style={{ background: '#0e0d12' }} />"),
    literal('<div style={{ color: "#F9F9FA" }} />'),
    literal("<div style={{ backgroundColor: 'rgb(255 255 255 / 0.02)' }} />"),
    literal("<div style={{ borderColor: 'rgba(0, 0, 0, 0.5)' }} />"),
    literal("<div style={{ color: 'hsl(180 50% 50%)' }} />"),
    literal("<div style={{ color: 'red' }} />"),
    literal("<div style={{ outlineColor: 'White' }} />"),
    literal('<div style={{ color: `#fff` }} />'),
    // Inside a longer value.
    literal("<div style={{ border: '1px solid #fff' }} />"),
    literal("<div style={{ boxShadow: '0 0 0 3px rgb(0 0 0 / 0.5)' }} />"),
    literal("<div style={{ background: 'linear-gradient(red, var(--bg))' }} />"),
    // A custom property's value is a colour too.
    literal("<div style={{ '--chip': '#f0625b' } as CSSProperties} />"),
    // Branches, casts and fallbacks.
    literal("<div style={{ color: hot ? '#f00' : 'var(--text)' }} />"),
    literal("<div style={{ color: hot ? '#f00' : '#0f0' }} />", 2),
    literal("<div style={{ color: userColour || '#fff' }} />"),
    literal("<div style={{ color: '#fff' as string }} />"),
    literal("<div style={hot ? { color: '#f00' } : undefined} />"),
    literal("<div style={{ color: '#fff', background: '#000' }} />", 2),
    // SVG presentation attributes.
    literal('<svg><path fill="#fff" /></svg>'),
    literal('<svg><path stroke="red" /></svg>'),
    literal("<svg><stop stopColor={'#56ceb7'} /></svg>"),
  ].map((test) => test),
});
