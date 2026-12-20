import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { COPY, isLocale } from '../copy';

const SIZE = { width: 1200, height: 630 };
const TEXT = '#f9f9fa';
const MUTED = '#99989c';
const GROUND = '#0e0d12';
// An image can't read CSS: this is the default theme's --accent, which tests/accent.test.ts holds it to.
const ACCENT = '#56ceb7';

/**
 * Files under web/public, which the server image ships beside the standalone build. The server
 * runs from web/ in development, in tests and in the container, so the path is relative to it.
 * Each file is read once per server process: the fonts, backdrop and lockup never change.
 */
const assets = new Map<string, Promise<Buffer>>();
function asset(name: string) {
  let pending = assets.get(name);
  if (!pending) {
    pending = readFile(join(process.cwd(), 'public/site/og', name));
    assets.set(name, pending);
    // A failed read is not cached, so a transient disk error can recover on the next request.
    void pending.catch(() => assets.delete(name));
  }
  return pending;
}

/** The social image is the same PNG for every visitor of a locale. */
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=31536000, stale-while-revalidate=604800';

/**
 * The social image: the generated stack of forms on its graphite backdrop, with the headline set
 * over the empty left half. A route handler rather than the `opengraph-image` file convention:
 * the page includes it only when SITE_URL gives it an absolute address, and the convention would
 * otherwise emit a guessed localhost URL whenever SITE_URL is unset.
 */
export async function GET(_request: Request, ctx: RouteContext<'/[locale]/og'>) {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];
  const [background, regular, semibold, lockup] = await Promise.all([
    asset('background.jpg'),
    asset('geist-400.ttf'),
    asset('geist-600.ttf'),
    asset('lockup.png'),
  ]);
  const src = `data:image/jpeg;base64,${background.toString('base64')}`;
  const lockupSrc = `data:image/png;base64,${lockup.toString('base64')}`;

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: GROUND, fontFamily: 'Geist' }}>
        <img src={src} width={1200} height={630} alt="" style={{ position: 'absolute', inset: 0 }} />
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: 600, height: '100%', padding: '64px 0 64px 72px' }}>
          <img src={lockupSrc} width={195} height={44} alt="" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {/* One sentence per line, as the headline breaks on the page. */}
            <div style={{ display: 'flex', flexDirection: 'column', fontSize: locale === 'de' ? 50 : 58, fontWeight: 600, lineHeight: 1.06, letterSpacing: '-0.04em', color: TEXT }}>
              {copy.hero.title.split(/(?<=\.)\s+/).map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 24, color: MUTED }}>
              <div style={{ width: 10, height: 10, borderRadius: 5, background: ACCENT }} />
              {locale === 'de' ? 'Open Source. Deine Daten bleiben bei dir.' : 'Open source. Your data stays where you put it.'}
            </div>
          </div>
        </div>
      </div>
    ),
    {
      ...SIZE,
      headers: { 'cache-control': CACHE_CONTROL },
      fonts: [
        { name: 'Geist', data: regular, weight: 400, style: 'normal' },
        { name: 'Geist', data: semibold, weight: 600, style: 'normal' },
      ],
    },
  );
}
