import { NextResponse, type NextRequest } from 'next/server';
import { isDemoMode } from '@/lib/demo/mode';
import {
  DEMO_VISITOR_COOKIE, DEMO_VISITOR_COOKIE_MAX_AGE, DEMO_VISITOR_HEADER, signedDemoVisitorCookie, verifyDemoVisitorCookie,
} from '@/lib/demo/visitor-cookie';
import { DEMO_URL, isLandingOnly } from '@/lib/site';

// Only the public site's own pages are reachable in landing-only mode: /en/how-it-works stays,
// /en/app and any other one-segment address is a 404.
const publicPath = /^\/(?:en(?:\/(?:how-it-works|og|imprint|privacy))?|de(?:\/(?:how-it-works|og|impressum|datenschutz))?)\/?$/;
const demoPath = /^\/(?:en|de)\/demo\/?$/;
const publicAssets = /^\/(?:_next\/static\/|_next\/image(?:\/|$)|site\/|icons\/|robots\.txt$|sitemap\.xml$|icon\.[^/]+$|apple-icon\.png$)/;
/** An address a person could have typed: no API route and no file. */
const pageLike = /^\/(?!api(?:\/|$))[^.]*$/;
// The app icons are public brand files, never private data. The manifest is app-only: it is not in
// this list, so landing-only mode answers it with 404.

/** Ensures every demo visitor has a signed id, passed upstream in a header for this request too. */
function demoVisitor(request: NextRequest) {
  const incoming = request.cookies.get(DEMO_VISITOR_COOKIE)?.value;
  const verified = verifyDemoVisitorCookie(incoming);
  const value = verified ? incoming! : signedDemoVisitorCookie();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(DEMO_VISITOR_HEADER, value);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (!verified) {
    response.cookies.set(DEMO_VISITOR_COOKIE, value, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: DEMO_VISITOR_COOKIE_MAX_AGE,
    });
  }
  return response;
}

export function proxy(request: NextRequest) {
  // The matcher already excludes these, so the proxy never signs a cookie for them; this guard
  // also holds when the function is called directly.
  if (publicAssets.test(request.nextUrl.pathname)) return NextResponse.next();
  if (isDemoMode()) return demoVisitor(request);
  if (!isLandingOnly()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new NextResponse(null, { status: 405 });
  if (pathname === '/') {
    const landing = request.nextUrl.clone();
    landing.pathname = '/en';
    return NextResponse.redirect(landing, 308);
  }
  if (demoPath.test(pathname)) return NextResponse.redirect(DEMO_URL, 308);
  if (publicPath.test(pathname) || publicAssets.test(pathname)) return NextResponse.next();
  if (pageLike.test(pathname)) {
    // No page has this address, so the site answers with its own 404 and never reaches the app's route.
    const missing = request.nextUrl.clone();
    missing.pathname = /^\/de(?:\/|$)/.test(pathname) ? '/de/not-found' : '/en/not-found';
    missing.search = '';
    return NextResponse.rewrite(missing);
  }
  return new NextResponse(null, { status: 404 });
}

// Let the backup upload reach its route without Next buffering (and truncating at 10 MB) the body.
// The route checks landing-only mode and the owner itself. Static files skip the proxy entirely:
// they need no visitor cookie, landing-only check or mode redirect.
export const config = {
  matcher: ['/((?!api/import$|_next/static/|_next/image(?:/|$)|site/|icons/|robots\\.txt$|sitemap\\.xml$|icon\\.[^/]+$|apple-icon\\.png$).*)'],
};
