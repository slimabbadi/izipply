import guardedHover from './guarded-hover.mjs';
import noRawColour from './no-raw-colour.mjs';
import noUndefinedToken from './no-undefined-token.mjs';
import { fontSizeScale, radiusToken, shadowToken, zIndexScale } from './token-scales.mjs';

/** izipply's own Stylelint rules, registered as `izipply/<name>`. Fixtures are in tests/lint/. */
export default [guardedHover, noRawColour, noUndefinedToken, radiusToken, shadowToken, fontSizeScale, zIndexScale];
