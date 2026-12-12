import type { ResumeVariant, VariantLink } from './types';

/**
 * The storage budget for résumé variants. `unlimitedStorage` lifts the platform cap, so these are ours:
 * six files is a filing system the owner can still scan, and 30 MB keeps a backup under roughly 40 MB
 * once base64 inflates it. No UI in this slice; `variantCapProblem` is the one rule later steps share.
 */
export const MAX_VARIANTS = 6;
export const MAX_VARIANT_BYTES = 8 * 1024 * 1024;
export const MAX_VARIANT_TOTAL_BYTES = 30 * 1024 * 1024;
/** Room for any `data:` MIME type we store and its `;base64,` separator. */
const DATA_URL_PREFIX_ALLOWANCE = 128;
/** Base64 is 4 characters per 3 bytes, so an 8 MB file is at most this many characters plus the prefix. */
export const MAX_VARIANT_DATA_URL = Math.ceil(MAX_VARIANT_BYTES / 3) * 4 + DATA_URL_PREFIX_ALLOWANCE;
/** Corrections keep the trail without keeping every tap of a dropdown forever. */
export const MAX_CORRECTIONS = 20;

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** `data:<mime>;base64,` with optional `;name=value` parameters, the only form a file reader produces. */
const DATA_URL_PREFIX = /^data:[\w!#$&^.+-]+\/[\w!#$&^.+-]+(?:;[\w-]+=[\w.-]+)*;base64,/;
/** Padding only at the end, and no stray bits in the last character before it. */
const BASE64 = /^[A-Za-z0-9+/]*(?:[AQgw]==|[AEIMQUYcgkosw048]=)?$/;

/**
 * How many bytes a base64 data URL decodes to, or `undefined` when it isn't a canonical one. A restore trusts
 * this, never the sizes claimed beside the file: a hand-edited backup can declare one byte and carry a megabyte.
 */
export function dataUrlBytes(dataUrl: string): number | undefined {
  const prefix = DATA_URL_PREFIX.exec(dataUrl)?.[0];
  if (!prefix) return undefined;
  const payload = dataUrl.slice(prefix.length);
  if (payload.length % 4 || !BASE64.test(payload)) return undefined;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return (payload.length / 4) * 3 - padding;
}

/** The one test for a deleted variant: any recorded time counts, `0` included. */
export const isTombstone = (variant: { deletedAt?: number | null }): boolean => variant.deletedAt != null;

/** Tombstones stay in the list so a past link can still read its name, but they hold no bytes. */
export const liveVariants = (variants: ResumeVariant[]): ResumeVariant[] =>
  variants.filter((variant) => !isTombstone(variant));

/**
 * The variant a recorded application gets when the owner picked none: the variant of the most recent
 * link, then (for links whose variant was deleted) the most recent link to a variant that still exists,
 * then the first live variant, then none. Derived from the links themselves, so there is no separate
 * "last choice" key to drift out of date.
 */
export function lastVariant(
  variants: ResumeVariant[],
  links: Record<string, VariantLink>,
): ResumeVariant | undefined {
  const live = liveVariants(variants);
  const newestFirst = Object.values(links).sort((a, b) => b.at - a.at);
  for (const link of newestFirst) {
    const found = live.find((variant) => variant.id === link.variantId);
    if (found) return found;
  }
  return live[0];
}

/**
 * The link an application should have once it is recorded. `variantId` says what the caller knows:
 * an id is the variant the owner picked; `null` means the résumé sent is not a variant (the single saved
 * résumé, or none attached), so nothing is assumed and an earlier assumption no longer holds; `undefined`
 * means the caller doesn't know, and only then is the last choice assumed. A choice the owner made is never
 * rewritten. A variant that no longer exists (not even as a tombstone) is never linked.
 */
export function linkFor(
  variants: ResumeVariant[],
  links: Record<string, VariantLink>,
  applicationId: string,
  variantId?: string | null,
  at = Date.now(),
): VariantLink | undefined {
  const existing = links[applicationId];
  if (existing?.source === 'chosen') return existing;
  if (variantId === null) return undefined;
  if (variantId !== undefined) {
    // Deleted variants keep their links, so a tombstone is a legitimate choice; an id nothing knows is not.
    const chosen = variants.find((variant) => variant.id === variantId);
    if (!chosen) return existing;
    return { variantId: chosen.id, at, source: 'chosen', corrections: [] };
  }
  if (existing) return existing;
  const fallback = lastVariant(variants, links);
  return fallback ? { variantId: fallback.id, at, source: 'default', corrections: [] } : undefined;
}

/**
 * The owner corrected which résumé a past application used. The link moves to the corrected variant and
 * the trail grows; correcting makes the record the owner's own, so it is no longer an assumption. The
 * link keeps when it was first recorded, and the job's `history` and `updatedAt` are none of this
 * function's business: a variant choice is not a status event.
 */
export function applyLinkCorrection(
  link: VariantLink | undefined,
  to: string,
  at = Date.now(),
): VariantLink {
  const corrections = [...(link?.corrections ?? []), { from: link?.variantId, to, at }];
  return {
    variantId: to,
    at: link?.at ?? at,
    source: 'chosen',
    corrections: corrections.slice(-MAX_CORRECTIONS),
  };
}

/** What the owner's variants cost: live records only, because a tombstone's bytes are gone. */
export function variantUsage(variants: ResumeVariant[]): { count: number; bytes: number } {
  const live = liveVariants(variants);
  return { count: live.length, bytes: live.reduce((sum, variant) => sum + variant.size, 0) };
}

/** The caps as one answer, so adding, replacing and restoring a variant refuse for the same reasons. */
export function variantCapProblem(variants: ResumeVariant[]): string | undefined {
  const { count, bytes } = variantUsage(variants);
  if (count > MAX_VARIANTS) return `${count} résumé variants is more than the ${MAX_VARIANTS} allowed.`;
  const tooBig = liveVariants(variants).find((variant) => variant.size > MAX_VARIANT_BYTES);
  if (tooBig) return `${tooBig.name || 'One file'} is larger than ${megabytes(MAX_VARIANT_BYTES)}.`;
  if (bytes > MAX_VARIANT_TOTAL_BYTES) {
    return `Your résumé variants add up to more than ${megabytes(MAX_VARIANT_TOTAL_BYTES)}.`;
  }
  return undefined;
}
