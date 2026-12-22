// The design system's guard for CSS: values that have a token or a scale in DESIGN.md must use it, so a new element
// cannot drift from the rest. `pnpm lint:css` runs it over the extension, the web app and the public pages, and
// `pnpm check` includes it. The rules are in stylelint-rules/ with fixtures in tests/lint/.
//
// A value that really is one-off (landing art, a third-party page) is disabled where it is written, with the reason:
//   /* stylelint-disable-next-line izipply/no-raw-colour -- <why this one is not a token> */
// A disable without a reason, one that no longer suppresses anything, and one naming an unknown rule all fail.
// Not checked: spacing (no token scale exists, only a 4px rhythm), and CSS inside TypeScript strings
// (src/content/panel-css.ts, recorded in DESIGN.md "Not canonized").
import plugins from './stylelint-rules/index.mjs';

/** The type scale in DESIGN.md Typography, plus 22px (the extension's h1 and the sign-in title), 11px (key hints) and 40px (the side panel's count of new jobs). */
const APP_SIZES = [11, 12, 12.5, 13, 14, 15, 17, 22, 24, 30, 40];
/** The public pages set their own larger display type in site.css. */
const SITE_SIZES = [...APP_SIZES, 13.5, 15.5, 16, 19, 20];

export default {
  plugins,
  reportDescriptionlessDisables: true,
  reportInvalidScopeDisables: true,
  reportNeedlessDisables: true,
  rules: {
    'izipply/no-raw-colour': true,
    'izipply/no-undefined-token': true,
    'izipply/radius-token': true,
    'izipply/shadow-token': true,
    'izipply/font-size-scale': { sizes: APP_SIZES, fluid: false },
    'izipply/z-index-scale': 10,
  },
  overrides: [
    {
      // The extension and the styles it shares with the web app. The web app's own sheets still have unguarded ones.
      files: ['src/**/*.css'],
      rules: { 'izipply/guarded-hover': true },
    },
    {
      // Where the colours are defined. Nothing else may spell one.
      files: ['src/ui/tokens.css', 'src/ui/accents.css'],
      rules: { 'izipply/no-raw-colour': null },
    },
    {
      files: ['web/app/**/site.css'],
      rules: { 'izipply/font-size-scale': { sizes: SITE_SIZES, fluid: true } },
    },
    {
      // The landing page follows its Doop design (frames C.1) and sets its own display sizes. Its off-scale corners
      // and shadows stay disabled where they are written.
      files: ['web/app/**/landing.css'],
      rules: {
        'izipply/font-size-scale': { sizes: [...SITE_SIZES, 18, 21, 23, 25, 26, 29, 35, 50], fluid: true },
      },
    },
  ],
  // design-kit/ is the reference the product was drawn from; no product code reads it.
  ignoreFiles: ['**/node_modules/**', '**/.output/**', '**/.wxt/**', '**/.next*/**', '**/dist/**', '**/.wrangler/**', 'design-kit/**', 'e2e/output/**'],
};
