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
  // Demo mode runs the normal Drizzle migrations from disk and loads PGlite's WASM/data files at runtime.
  outputFileTracingIncludes: {
    '/*': [
      './drizzle/**/*',
      './node_modules/@electric-sql/pglite/**/*',
      '../node_modules/.pnpm/@electric-sql+pglite*/node_modules/@electric-sql/pglite/**/*',
    ],
  },
  // The public site and the private app have separate root layouts, so an unmatched URL needs a
  // document of its own rather than a `not-found.tsx` wrapped by one of them.
  experimental: {
    globalNotFound: true,
    // CSV import caps a chosen file at 2 MB (web/lib/csv-file.ts). Escaping can double the text
    // in the action's JSON body, so it gets 6 MB; the zod row/cell caps are the per-row guard.
    serverActions: { bodySizeLimit: '6mb' },
  },
};

export default config;
