import { NextResponse, type NextRequest } from 'next/server';
import { isLandingOnly } from '@/lib/site';

const publicPath = /^\/(?:en|de)(?:\/[^/]+)?\/?$/;
const publicAssets = /^\/(?:_next\/static\/|site\/|icons\/|robots\.txt$|sitemap\.xml$|icon\.(?:png|svg)$|apple-icon\.png$)/;
// The app icons are public brand files, never private data. The manifest is app-only: it is not in
// this list, so landing-only mode answers it with 404.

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
