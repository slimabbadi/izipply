/**
 * The accent themes the owner can pick. Their colours are in src/ui/accents.css. The choice is per browser: it is
 * never synced, exported or sent to the server.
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

/** The web app's localStorage key. */
export const ACCENT_KEY = 'jobfill:accent';

/** A stored or attribute value as a theme. Anything unknown, or nothing, is the default. */
export function toAccent(value: unknown): Accent {
  return ACCENTS.find((accent) => accent.id === value)?.id ?? DEFAULT_ACCENT;
}

/**
 * Inlined in the web app's <head>, so the stored theme is on <html> before the first paint. It runs before any
 * module loads, so it can't use safe-storage: blocked storage throws and leaves the default from the server.
 */
export const ACCENT_BOOT_SCRIPT = `try{var a=localStorage.getItem(${JSON.stringify(ACCENT_KEY)});if(${JSON.stringify(ACCENTS.map((accent) => accent.id))}.indexOf(a)>=0)document.documentElement.setAttribute('data-accent',a)}catch(e){}`;
