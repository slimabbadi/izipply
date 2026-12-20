import { createHash } from 'node:crypto';

/** A strong ETag for a response body: SHA-256 of its UTF-8 bytes, in quotes. */
export function strongEtag(body: string): string {
  return `"${createHash('sha256').update(body).digest('base64url')}"`;
}

/**
 * Whether an `If-None-Match` header selects this ETag. Compares tags weakly, as If-None-Match asks,
 * and accepts a list of tags or `*`.
 */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  const target = etag.replace(/^W\//, '');
  for (const match of header.matchAll(/(?:W\/)?"[^"]*"|\*/g)) {
    if (match[0] === '*' || match[0].replace(/^W\//, '') === target) return true;
  }
  return false;
}
