import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { COPY, isLocale } from '../copy';

const SIZE = { width: 1200, height: 630 };

// DESIGN.md: canvas graphite, raised graphite, text, muted text and Signal Blue, nothing decorative.
const GROUND = '#0d0e10';
const RAISED = '#15161a';
const TEXT = '#ececef';
const MUTED = '#a0a3ad';
const ACCENT = '#5c7cfa';

/** The wordmark's tally: four strokes and a slash, as in `src/ui/icons.tsx`. */
function Mark() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, width: 76, height: 76 }}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} style={{ width: 9, height: 64, borderRadius: 5, background: TEXT }} />
      ))}
      <div style={{ width: 9, height: 78, borderRadius: 5, background: ACCENT, transform: 'rotate(56deg)' }} />
    </div>
  );
}

/**
 * The social image as a route handler rather than the `opengraph-image` file convention: the page
 * includes it only when SITE_URL gives it an absolute address, and the convention would otherwise
 * emit a guessed localhost URL whenever SITE_URL is unset.
 */
export async function GET(_request: Request, ctx: RouteContext<'/[locale]/og'>) {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) notFound();
  const copy = COPY[locale];

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 72,
          background: GROUND,
          color: TEXT,
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 112,
              height: 112,
              borderRadius: 26,
              background: RAISED,
              border: '2px solid rgba(255,255,255,0.07)',
            }}
          >
            <Mark />
          </div>
          <div style={{ fontSize: 84, fontWeight: 700, letterSpacing: '-0.05em' }}>izipply</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ width: 88, height: 6, borderRadius: 3, background: ACCENT }} />
          <div style={{ fontSize: 46, lineHeight: 1.2, color: MUTED, maxWidth: 980 }}>{copy.hero.title}</div>
        </div>
      </div>
    ),
    SIZE,
  );
}
