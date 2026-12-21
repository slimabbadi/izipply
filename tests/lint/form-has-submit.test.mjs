// @vitest-environment node
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import rule from '../../eslint-rules/form-has-submit.mjs';
import { errors } from './tester.mjs';

// The shared tester parses plain TypeScript; these fixtures are JSX.
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
});
const tsx = (code) => ({ code, filename: 'fixture.tsx' });
const noSubmit = (code) => ({ ...tsx(code), errors: errors('noSubmit', 1) });

tester.run('form-has-submit', rule, {
  valid: [
    '<form action={save}><Button type="submit">Save</Button></form>',
    '<form action={save}><Button onClick={cancel}>Cancel</Button><Button type="submit">Save</Button></form>',
    // A native button without a type submits.
    '<form action={save}><Button onClick={cancel}>Cancel</Button><button>Save</button></form>',
    '<form action={save}><Button onClick={cancel}>Cancel</Button><input type="submit" /></form>',
    // A type decided elsewhere is the caller's business.
    '<form action={save}><Button type={kind}>Save</Button></form>',
    '<form action={save}><Button {...props}>Save</Button></form>',
    // No shared Button: the submit control may live in the component.
    '<form action={save}><SaveButton /></form>',
    '<div><Button>Open</Button></div>',
  ].map(tsx),
  invalid: [
    // The sign-in page as it shipped in v0.9.6.
    noSubmit('<form action={signInAction} className="mt-2"><Button variant="primary">Sign in with Google</Button></form>'),
    noSubmit('<form onSubmit={save}><div><Button type="button">Save</Button></div></form>'),
    noSubmit('<form action={save}><Button>Save</Button><button type="button">Close</button></form>'),
    // A submit button in another form doesn't count.
    noSubmit('<><form action={a}><Button type="submit">A</Button></form><form action={b}><Button>B</Button></form></>'),
  ],
});
