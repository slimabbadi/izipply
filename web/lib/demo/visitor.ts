import { cookies, headers } from 'next/headers';
import { DEMO_VISITOR_COOKIE, DEMO_VISITOR_HEADER, verifyDemoVisitorCookie } from './visitor-cookie';

/**
 * The visitor id for the current request. proxy.ts puts a signed cookie value on every request, both
 * in a cookie for later requests and in a request header so the very first visit already has one.
 */
export async function resolveDemoVisitorId(): Promise<string> {
  const fromHeader = verifyDemoVisitorCookie((await headers()).get(DEMO_VISITOR_HEADER) ?? undefined);
  if (fromHeader) return fromHeader;
  const fromCookie = verifyDemoVisitorCookie((await cookies()).get(DEMO_VISITOR_COOKIE)?.value);
  if (fromCookie) return fromCookie;
  throw new Error('The demo visitor cookie is missing. Reload the page with demo mode enabled.');
}
