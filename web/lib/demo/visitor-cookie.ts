import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const DEMO_VISITOR_COOKIE = 'jobfill_demo_visitor';
/** Passed by proxy.ts so even the first request (before the browser has the cookie) reaches the right visitor. */
export const DEMO_VISITOR_HEADER = 'x-jobfill-demo-visitor';
export const DEMO_VISITOR_COOKIE_MAX_AGE = 7 * 24 * 60 * 60;

/** One signing key for every instance, so a cookie stays valid when serverless routes land on different instances. */
const secret = () => process.env.JOBFILL_DEMO_SECRET?.trim() || process.env.BETTER_AUTH_SECRET?.trim() || 'izipply-demo-visitor';
const VISITOR_ID = /^[A-Za-z0-9_-]{16,128}$/;

export function newDemoVisitorId(): string {
  return randomBytes(24).toString('base64url');
}

function signature(id: string): string {
  return createHmac('sha256', secret()).update(`demo-visitor:${id}`).digest('base64url');
}

/** `<id>.<signature>`, so a visitor cannot choose another visitor's id or an invalid one. */
export function signedDemoVisitorCookie(id = newDemoVisitorId()): string {
  return `${id}.${signature(id)}`;
}

export function verifyDemoVisitorCookie(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const id = value.slice(0, dot);
  const given = value.slice(dot + 1);
  if (!VISITOR_ID.test(id)) return undefined;
  const expected = signature(id);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  return id;
}
