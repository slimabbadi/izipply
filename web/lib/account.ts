/**
 * What the sidebar account row shows about the signed-in owner. Kept out of the server auth module
 * so the client component and the URL/initials tests read the same rules.
 */
export interface AccountDetails {
  name: string;
  email: string;
  image: string | null;
}

/** What an unidentified session shows instead of inventing a person (DEV_SKIP_SIGN_IN). */
export const ACCOUNT_UNKNOWN = 'Signed in';

/** A Google profile picture is only drawn from https on googleusercontent.com. */
export function avatarUrl(image: string | null | undefined): string | null {
  const value = image?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'googleusercontent.com' && !host.endsWith('.googleusercontent.com')) return null;
  return url.href;
}

/** The name to show, falling back to the email and then to a neutral label. */
export function accountName(account: AccountDetails | null): string {
  if (!account) return ACCOUNT_UNKNOWN;
  return account.name.trim() || account.email.trim() || ACCOUNT_UNKNOWN;
}

export function accountEmail(account: AccountDetails | null): string {
  return account?.email.trim() ?? '';
}

/** One or two initials for the avatar fallback; never more than the first letter of the first and last words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const firstLetter = (word: string) => [...word][0] ?? '';
  const last = words.length > 1 ? firstLetter(words[words.length - 1]!) : '';
  return (firstLetter(words[0]!) + last).toUpperCase();
}
