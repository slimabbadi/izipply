import { NextResponse, type NextRequest } from 'next/server';
import { isLandingOnly } from '@/lib/site';

const publicPath = /^\/(?:en|de)(?:\/[^/]+)?\/?$/;
const publicAssets = /^\/(?:_next\/static\/|site\/|robots\.txt$|sitemap\.xml$|icon\.(?:png|svg)$|apple-icon\.png$)/;

export function proxy(request: NextRequest) {
  if (!isLandingOnly()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new NextResponse(null, { status: 405 });
  if (pathname === '/') {
    const landing = request.nextUrl.clone();
    landing.pathname = '/en';
    return NextResponse.redirect(landing, 308);
  }
  if (publicPath.test(pathname) || publicAssets.test(pathname)) return NextResponse.next();
  return new NextResponse(null, { status: 404 });
}

// Let the backup upload reach its route without Next buffering (and truncating at 10 MB) the body.
// The route checks landing-only mode and the owner itself.
export const config = {
  matcher: ['/((?!api/import$).*)'],
};
