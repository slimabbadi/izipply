/** Posting text is saved in one place and then travels: keep the cleaning and cap in one. */
export const POSTING_TEXT_LIMIT = 20_000;

/**
 * The posting text as it can be stored: Windows line endings become plain ones, and control
 * characters are dropped, except tabs and line breaks which a posting uses. Matches the web app's
 * posting-text sanitizer, without duplicating its unprintable-character pattern.
 */
export function sanitizePostingText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (ch) => (ch === '\t' || ch === '\n' ? ch : ''));
}

/**
 * Cleaned and kept within the stored size cap. A cut at the cap never leaves half of a surrogate
 * pair behind, which Postgres refuses in jsonb and would otherwise split a character.
 */
export function capPostingText(text: string): string {
  const clean = sanitizePostingText(text);
  const capped = clean.length > POSTING_TEXT_LIMIT ? clean.slice(0, POSTING_TEXT_LIMIT) : clean;
  return capped.replace(/\p{Cs}/gu, '');
}
