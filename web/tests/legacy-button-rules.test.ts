import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every stylesheet app.css imports sits in the `legacy` cascade layer, below Tailwind's utilities. A legacy rule
// that styles a shadcn Button through [data-slot='button'] loses every property the Button's own utilities also
// set, so it looks applied in the source and does nothing on the page. Those overrides go on the Button as
// utilities (or a variant) instead.
const LEGACY = ['src/ui/tokens.css', 'src/ui/btn.css', 'src/ui/bulk.css', 'src/ui/list-tools.css', 'src/ui/setting.css',
  'web/app/globals.css', 'web/app/bulk.css'];
const BUTTON_SETS = /^(display|height|min-height|padding[a-z-]*|background[a-z-]*|border[a-z-]*|color|font-size|font-weight|gap|white-space|box-shadow)$/;

function rules(css: string) {
  const found: { selector: string; properties: string[] }[] = [];
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const properties = match[2]!.split(';').map((part) => part.split(':')[0]!.trim()).filter(Boolean);
    found.push({ selector: match[1]!.trim(), properties });
  }
  return found;
}

describe('legacy CSS and shadcn Buttons', () => {
  it('sets no property on [data-slot=button] that the Button utilities would override', () => {
    const root = resolve(__dirname, '../..');
    const lost = LEGACY.flatMap((file) => rules(readFileSync(resolve(root, file), 'utf8'))
      .filter((rule) => rule.selector.includes("data-slot='button'") || rule.selector.includes('data-slot="button"'))
      .flatMap((rule) => rule.properties.filter((property) => BUTTON_SETS.test(property)).map((property) => `${file}: ${rule.selector} { ${property} }`)));
    expect(lost, 'Move these onto the Button as utilities or a variant').toEqual([]);
  });

  it('flags a rule that would lose to the utilities', () => {
    expect(rules(".bar [data-slot='button'] { height: 28px; flex: 1; }")
      .flatMap((rule) => rule.properties.filter((property) => BUTTON_SETS.test(property)))).toEqual(['height']);
  });
});
