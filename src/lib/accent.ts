/**
 * The accent themes the owner can pick. Their colours are in src/ui/accents.css. The choice is one owner setting:
 * the server keeps it (last write wins), sync carries it to the extension, and each browser keeps a local copy for
 * pages that render before or without the server (the sign-in page, the extension with sync off). It is not in
 * any export or backup.
 */
export const ACCENTS = [
  { id: 'teal', name: 'Teal' },
  { id: 'yellow', name: 'Yellow' },
  { id: 'indigo', name: 'Indigo' },
  { id: 'orchid', name: 'Orchid' },
  { id: 'rose', name: 'Rose' },
] as const;

export type Accent = (typeof ACCENTS)[number]['id'];

export const DEFAULT_ACCENT: Accent = 'teal';

/** The ids as a tuple, for schemas that whitelist them. */
export const ACCENT_IDS = ACCENTS.map((accent) => accent.id) as [Accent, ...Accent[]];

/** The web app's localStorage key. */
export const ACCENT_KEY = 'jobfill:accent';

/** A value to show as a theme. Anything unknown, or nothing, is the default. */
export function toAccent(value: unknown): Accent {
  return parseAccent(value) ?? DEFAULT_ACCENT;
}

/**
 * A value to store or send as a theme: undefined unless it is exactly one of the five. Every write path uses this,
 * so a made-up value is refused instead of turning into teal.
 */
export function parseAccent(value: unknown): Accent | undefined {
  return ACCENTS.find((accent) => accent.id === value)?.id;
}

/**
 * Inlined in the web app's <head>, so the stored theme is on <html> before the first paint. It runs before any
 * module loads, so it can't use safe-storage: blocked storage throws and leaves the default from the server.
 */
export const ACCENT_BOOT_SCRIPT = `try{var a=localStorage.getItem(${JSON.stringify(ACCENT_KEY)});if(${JSON.stringify(ACCENTS.map((accent) => accent.id))}.indexOf(a)>=0)document.documentElement.setAttribute('data-accent',a)}catch(e){}`;
