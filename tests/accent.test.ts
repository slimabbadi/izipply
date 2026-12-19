// The accent themes: every colour pair measured from the CSS itself, so a theme that fails can't be added.
// No other test covers styling or the theme choice.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCENTS, ACCENT_BOOT_SCRIPT, ACCENT_IDS, ACCENT_KEY, DEFAULT_ACCENT, parseAccent, toAccent } from '../src/lib/accent';
import { getAccent, getAccentChoice, storeAccent } from '../src/lib/store';

const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries([keys].flat().map((key) => [key, stored.get(key)])),
        set: async (values: Record<string, unknown>) => Object.entries(values).forEach(([k, v]) => stored.set(k, v)),
      },
    },
  },
}));

const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('src/ui/tokens.css');
const accents = read('src/ui/accents.css');
const panel = read('src/content/panel-css.ts');

const declarations = (body: string) =>
  Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const rules = [...accents.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(',').map((s) => s.trim()),
  vars: declarations(m[2]!),
}));
/** The blocks that name a theme, and the one that derives the rest from it. */
const themes = Object.fromEntries(
  rules.flatMap((rule) => rule.selectors.flatMap((s) => {
    const id = /^\[data-accent='([\w-]+)'\]$/.exec(s)?.[1];
    return id ? [[id, rule.vars] as const] : [];
  })),
);
const derived = rules.find((rule) => '--on-accent' in rule.vars)!.vars;
const fixed = declarations(tokens);

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Expected a six digit hex colour, got ${hex}.`);
  return [0, 2, 4].map((i) => parseInt(match[1]!.slice(i, i + 2), 16) / 255) as Rgb;
};
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** OKLCH hue in degrees. */
const hue = (c: Rgb) => {
  const [r, g, b] = c.map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
};
const hueGap = (a: Rgb, b: Rgb) => {
  const gap = Math.abs(hue(a) - hue(b));
  return Math.min(gap, 360 - gap);
};

/** A theme's `--name` as it renders over `ground`: follows var() and the `color-mix(…, transparent)` tints. */
function resolve(vars: Record<string, string>, name: string, ground: Rgb): Rgb {
  const value = vars[name];
  if (!value) throw new Error(`${name} is not defined.`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (reference) return resolve(vars, reference, ground);
  const mix = /^color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, transparent\)$/.exec(value);
  if (!mix) return rgb(value);
  const colour = resolve(vars, mix[1]!, ground);
  const alpha = Number(mix[2]) / 100;
  return colour.map((c, i) => c * alpha + ground[i]! * (1 - alpha)) as Rgb;
}

const GROUNDS = ['--bg-sidebar', '--bg', '--bg-raised', '--bg-control', '--bg-hover', '--bg-active', '--bg-input'];
const panelVars = declarations(panel);
const grounds: [string, Rgb][] = [
  ...GROUNDS.map((name) => [name, rgb(fixed[name]!)] as [string, Rgb]),
  // The panel injected into job pages carries its own copy of the grounds.
  ...Object.entries(panelVars).filter(([name]) => name.startsWith('--bg')).map(([name, v]) => [`panel ${name}`, rgb(v)] as [string, Rgb]),
];
const STATUS_HUES = ['--s-filled', '--s-applied', '--s-interviewing', '--s-offer', '--s-rejected', '--attention', '--danger', '--success'];
const THEME_VARS = ['--accent', '--accent-fill', '--accent-fill-active', '--accent-fill-hover', '--accent-text'];

describe('accent themes', () => {
  it('lists the same themes the CSS defines, with teal as the default', () => {
    expect(Object.keys(themes)).toEqual(ACCENTS.map((a) => a.id));
    expect(DEFAULT_ACCENT).toBe('teal');
    const base = rules.find((rule) => rule.selectors.includes(':root') && '--accent' in rule.vars)!;
    expect(base.vars).toEqual(themes.teal);
    // Every theme also reaches a shadow host, for the in-page UI.
    for (const { id } of ACCENTS) {
      expect(rules.some((rule) => rule.selectors.includes(`:host([data-accent='${id}'])`))).toBe(true);
    }
  });

  describe.each(ACCENTS.map((a) => a.id))('%s', (id) => {
    const vars = { ...fixed, ...themes[id], ...derived };

    it('sets all five accent colours itself', () => {
      expect(Object.keys(themes[id]!).sort()).toEqual(THEME_VARS);
    });

    it('keeps small accent text at 4.5:1 on every ground and on its own tint', () => {
      for (const [name, ground] of grounds) {
        const text = resolve(vars, '--accent-text', ground);
        expect(contrast(text, ground), name).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, resolve(vars, '--accent-soft', ground)), `${name} tinted`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps text on filled buttons and selections at 4.5:1', () => {
      const none = rgb('#000000');
      for (const fill of ['--accent', '--accent-fill', '--accent-fill-hover', '--accent-fill-active']) {
        expect(contrast(resolve(vars, '--on-accent', none), resolve(vars, fill, none)), fill).toBeGreaterThanOrEqual(4.5);
      }
      for (const [name, ground] of grounds) {
        expect(contrast(resolve(vars, '--text', ground), resolve(vars, '--selection', ground)), name).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps the focus ring at 3:1 on every ground, and apart from a filled button by its gap', () => {
      const none = rgb('#000000');
      for (const [name, ground] of grounds) {
        expect(contrast(resolve(vars, '--focus-ring', ground), ground), name).toBeGreaterThanOrEqual(3);
      }
      // Ring, 2px --on-accent gap, fill: each neighbouring pair has to hold 3:1.
      const gap = resolve(vars, '--on-accent', none);
      expect(contrast(resolve(vars, '--focus-ring', none), gap)).toBeGreaterThanOrEqual(3);
      for (const fill of ['--accent-fill', '--accent-fill-hover', '--accent-fill-active']) {
        expect(contrast(gap, resolve(vars, fill, none)), fill).toBeGreaterThanOrEqual(3);
      }
    });

    it('stays at least 15° of hue from every status and attention colour, in the app and the panel', () => {
      const accent = resolve(vars, '--accent', rgb('#000000'));
      for (const [where, set] of [['app', fixed], ['panel', panelVars]] as const) {
        for (const status of STATUS_HUES) {
          if (set[status]) expect(hueGap(accent, rgb(set[status])), `${where} ${status}`).toBeGreaterThanOrEqual(15);
        }
      }
    });
  });

  it('gives the panel the same colours as the app, under the same names', () => {
    const copied = Object.keys(panelVars).filter((name) => /^--(bg|text|line|s-|attention$|danger$|success$)/.test(name));
    expect(copied.length).toBeGreaterThan(20);
    for (const name of copied) expect([name, panelVars[name]]).toEqual([name, fixed[name]]);
  });

  it('draws the checkbox tick, a literal in its image URL, in --on-accent', () => {
    const strokes = [...read('src/ui/bulk.css').matchAll(/stroke='%23([0-9a-f]{6})'/g)].map((m) => `#${m[1]}`);
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes)).toEqual(new Set([derived['--on-accent']]));
  });

  // The social image is drawn without CSS, so it holds the one copy of an accent outside the theme file.
  const SHARE_CARD = 'web/app/(site)/[locale]/og/route.tsx';

  it('draws the share card’s dot in the default theme’s accent', () => {
    expect(read(SHARE_CARD)).toContain(`const ACCENT = '${themes[DEFAULT_ACCENT]!['--accent']}';`);
  });

  it('has no accent colour written outside accents.css', () => {
    const hexes = Object.values(themes).flatMap((theme) => Object.values(theme)).map((v) => v.toLowerCase());
    // Also as channels, the form a translucent glow takes: rgb(86 206 183 / …) or rgba(86, 206, 183, …).
    const channels = hexes.map((hex) => rgb(hex).map((c) => Math.round(c * 255))).flatMap((c) => [c.join(' '), c.join(', ')]);
    const literals = [...hexes, ...channels];
    const files = ['src', 'web/app', 'web/components', 'web/lib'].flatMap((dir) =>
      readdirSync(join(__dirname, '..', dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(css|ts|tsx)$/.test(file) && !file.endsWith('accents.css'))
        .map((file) => `${dir}/${file}`))
      .filter((file) => file !== SHARE_CARD);
    const found = files.flatMap((file) => literals.filter((hex) => read(file).toLowerCase().includes(hex)).map((hex) => `${file} ${hex}`));
    expect(found).toEqual([]);
  });
});

describe('the stored choice', () => {
  beforeEach(() => {
    stored.clear();
    kept.clear();
    document.documentElement.setAttribute('data-accent', DEFAULT_ACCENT);
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null });
  });
  const kept = new Map<string, string>();
  const boot = () => {
    new Function(ACCENT_BOOT_SCRIPT)();
    return document.documentElement.getAttribute('data-accent');
  };

  it('falls back to teal for an unknown, missing or non-text value', () => {
    for (const value of ['mauve', '', undefined, null, 3, {}, 'Teal']) expect(toAccent(value)).toBe('teal');
    expect(toAccent('rose')).toBe('rose');
  });

  it('is applied by the boot script before anything loads, and ignored when unknown', () => {
    expect(boot()).toBe('teal');
    kept.set(ACCENT_KEY, 'orchid');
    expect(boot()).toBe('orchid');
    document.documentElement.setAttribute('data-accent', DEFAULT_ACCENT);
    kept.set(ACCENT_KEY, '"><script>');
    expect(boot()).toBe('teal');
  });

  it('leaves the default when the browser blocks storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new DOMException('blocked', 'SecurityError'); } });
    expect(boot()).toBe('teal');
  });

  it('parses only the five themes for a write, where a display falls back to teal', () => {
    for (const value of ['mauve', '', undefined, null, 3, {}, 'Teal', ' rose', 'rose ']) expect(parseAccent(value)).toBeUndefined();
    expect(ACCENT_IDS.map(parseAccent)).toEqual(ACCENT_IDS);
    expect(ACCENT_IDS).toEqual(ACCENTS.map((accent) => accent.id));
  });

  it('round-trips through the extension’s storage under its own keys, teal when unknown', async () => {
    expect(await getAccent()).toBe('teal');
    expect(await getAccentChoice()).toEqual({ accent: undefined, at: 0 });
    await storeAccent('indigo', 1_700_000_000_000);
    expect([...stored.keys()].sort()).toEqual(['accent', 'accentAt']);
    expect(await getAccent()).toBe('indigo');
    expect(await getAccentChoice()).toEqual({ accent: 'indigo', at: 1_700_000_000_000 });
    stored.set('accent', 'chartreuse');
    stored.set('accentAt', 'yesterday');
    expect(await getAccent()).toBe('teal');
    expect(await getAccentChoice()).toEqual({ accent: undefined, at: 0 });
  });
});
