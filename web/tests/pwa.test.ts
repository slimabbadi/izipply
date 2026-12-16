// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { GET } from '@/app/(app)/manifest.webmanifest/route';

const root = join(import.meta.dirname, '..');

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(?:ts|tsx|js|mjs|json|css|html)$/.test(entry.name) ? [path] : [];
  });
}

it('serves the app manifest without a session, with only public install details', async () => {
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/manifest+json');
  const manifest = await response.json();

  expect(manifest).toMatchObject({
    name: 'izipply',
    short_name: 'izipply',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0e0d12',
    theme_color: '#0d0c0f',
  });
  expect(Object.keys(manifest).sort()).toEqual([
    'background_color', 'display', 'icons', 'name', 'scope', 'short_name', 'start_url', 'theme_color',
  ]);
  expect(JSON.stringify(manifest)).not.toMatch(/owner|email|@|token|job/i);

  expect(manifest.icons).toEqual([
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const icon of manifest.icons) {
    const file = join(root, 'public', icon.src);
    expect(existsSync(file), icon.src).toBe(true);
    const bytes = readFileSync(file);
    expect(bytes.subarray(1, 4).toString(), icon.src).toBe('PNG');
    const [width, height] = icon.sizes.split('x').map(Number);
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }, icon.src).toEqual({ width, height });
  }
});

it('does not serve the app manifest on the landing-only site', () => {
  vi.stubEnv('SITE_LANDING_ONLY', '1');
  try {
    expect(GET().status).toBe(404);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('registers no service worker and keeps no offline cache in the web app', () => {
  const files = ['app', 'components', 'lib', 'public'].flatMap((dir) => sources(join(root, dir)));
  for (const file of files) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/serviceWorker|service-worker|workbox/i);
  }
  expect(existsSync(join(root, 'public', 'sw.js'))).toBe(false);
});
