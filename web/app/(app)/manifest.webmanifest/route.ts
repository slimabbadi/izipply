import { isLandingOnly } from '@/lib/site';

/** The private app's home-screen identity. Static values only: no session, no owner data. */
const APP_MANIFEST = {
  name: 'izipply',
  short_name: 'izipply',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#0e0d12',
  theme_color: '#0d0c0f',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export function GET() {
  // The landing-only site has no private app to install.
  if (isLandingOnly()) return new Response(null, { status: 404 });
  return new Response(JSON.stringify(APP_MANIFEST), {
    headers: {
      'content-type': 'application/manifest+json',
      'cache-control': 'public, max-age=3600',
    },
  });
}
