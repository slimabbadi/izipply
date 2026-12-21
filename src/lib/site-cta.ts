/**
 * Whether a homepage's hero action row links to the demo. The deploy check and the site watch
 * (scripts/site-watch.mjs) run this against izipply.com, and web/tests/waitlist.test.ts runs it
 * against the rendered landing page, so a redesign that moves the call to action fails a test
 * before it fails a deploy. The page links to the demo in several places, so the link has to be
 * inside the hero's ln-actions row.
 */
export function hasDemoCta(html: string): boolean {
  const cta = /<div\b[^>]*\bclass=("|')[^"']*\bln-actions\b[^"']*\1[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (!cta) return false;
  return /<a\b[^>]*\bhref=("|')https:\/\/demo\.izipply\.com\/?\1/i.test(cta[2]!);
}
