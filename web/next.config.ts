import path from 'node:path';
import type { NextConfig } from 'next';
import { isDemoMode } from './lib/demo/mode';
import { DEMO_URL } from './lib/site';

const config: NextConfig = {
  // The job types in ../src/lib are shared with the extension.
  turbopack: { root: path.resolve(import.meta.dirname, '..') },
  outputFileTracingRoot: path.resolve(import.meta.dirname, '..'),
  output: process.env.JOBFILL_STANDALONE === '1' ? 'standalone' : undefined,
  poweredByHeader: false,
  // Public brand images and app icons keep their names across requests, so browsers and CDNs may
  // hold them for a year. Hashed _next/static files already get this from Next.
  async headers() {
    const immutable = [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }];
    const security = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ];
    return [
      { source: '/:path*', headers: security },
      { source: '/site/:path*', headers: immutable },
      { source: '/icons/:path*', headers: immutable },
    ];
  },
  // The old hand-made demo pages now live at DEMO_URL; demo mode itself never redirects them.
  async redirects() {
    if (isDemoMode()) return [];
    return [
      { source: '/en/demo', destination: DEMO_URL, permanent: true },
      { source: '/de/demo', destination: DEMO_URL, permanent: true },
    ];
  },
  // It covers the phone navigation.
  devIndicators: false,
  // E2E runs a second dev server with SITE_URL unset; a separate build directory keeps the two apart.
  distDir: process.env.NEXT_DIST_DIR?.trim() || '.next',
  // Demo mode runs the normal Drizzle migrations from disk at runtime.
  outputFileTracingIncludes: {
    '/*': ['./drizzle/**/*'],
  },
  // The public site and the private app have separate root layouts, so an unmatched URL needs a
  // document of its own rather than a `not-found.tsx` wrapped by one of them.
  experimental: {
    globalNotFound: true,
    // Self-hosted runs one server process, and several next start servers can share one build
    // directory with different SITE_URL values (e2e workers). Keep runtime ISR entries per
    // process so a page rendered for one URL is never served to another.
    isrFlushToDisk: false,
    // CSV import caps a chosen file at 2 MB (web/lib/csv-file.ts). Escaping can double the text
    // in the action's JSON body, so it gets 6 MB; the zod row/cell caps are the per-row guard.
    serverActions: { bodySizeLimit: '6mb' },
  },
};

export default config;
