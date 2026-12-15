import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import { Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';

/** When true, scenes draw only the bare 1200×542 UI: no caption, camera or cursor. Used to export clean captures. */
export const CaptureCtx = createContext(false);

/** Every move, fade and entrance uses ease in-out. Never linear. */
export const ease = Easing.bezier(0.37, 0, 0.63, 1);
export const ramp = (frame: number, [a, b]: [number, number], [x, y]: [number, number]) =>
  interpolate(frame, [a, b], [x, y], { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

/** The stage: the mock UI is drawn at 1200×542 and shown at 1.44× inside the window. */
export const NW = 1200;
export const NH = 542;
export const WINDOW = { x: 96, y: 262, w: 1728, h: 780 };
export const BASE = WINDOW.w / NW;

export const STATUS = {
  saved: ['Saved', 'var(--s-saved)'],
  filled: ['Filled, not sent', 'var(--s-filled)'],
  applied: ['Applied', 'var(--s-applied)'],
  interviewing: ['Interviewing', 'var(--s-interviewing)'],
  offer: ['Offer', 'var(--s-offer)'],
  rejected: ['Rejected', 'var(--s-rejected)'],
} as const;
export type StatusKey = keyof typeof STATUS;

export const Chip = ({ s }: { s: StatusKey }) => (
  <span className="chip" style={{ '--c': STATUS[s][1] } as CSSProperties}>{STATUS[s][0]}</span>
);

export const Logo = ({ height = 22 }: { height?: number }) => <Img src={staticFile('brand/lockup.svg')} style={{ height }} />;
export const Mark = () => (
  <svg viewBox="4 4 56 56"><path fill="#56ceb7" d="M19 8H30A26 26 0 0 0 56 34V45A11 11 0 0 1 45 56H19A11 11 0 0 1 8 45V19A11 11 0 0 1 19 8ZM37 8H45A11 11 0 0 1 56 19V27A19 19 0 0 1 37 8Z" /></svg>
);

/** Fades a scene in and out. Cuts stay at 8 frames. */
export const SceneFade = ({ duration, children }: { duration: number; children: ReactNode }) => {
  const f = useCurrentFrame();
  const o = Math.min(ramp(f, [0, 8], [0, 1]), ramp(f, [duration - 8, duration], [1, 0]));
  return <div style={{ position: 'absolute', inset: 0, opacity: o }}>{children}</div>;
};

/** Caption block above the window. It stays still while the camera moves. */
export const Caption = ({ kicker, head, sub, at = 6 }: { kicker?: string; head: string; sub?: string; at?: number }) => {
  const f = useCurrentFrame();
  if (useContext(CaptureCtx)) return null;
  const o = ramp(f, [at, at + 14], [0, 1]);
  const y = ramp(f, [at, at + 14], [14, 0]);
  return (
    <div style={{ position: 'absolute', left: WINDOW.x, top: 52, width: WINDOW.w, opacity: o, transform: `translateY(${y}px)` }}>
      {kicker && <div className="cap-kicker">{kicker}</div>}
      <div className="cap-head">{head}</div>
      {sub && <div className="cap-sub" style={{ marginTop: 10 }}>{sub}</div>}
    </div>
  );
};

export interface Key { at: number; x: number; y: number; s: number }
/** The camera: one glide between keys, centred on a point of the mock UI. Coordinates are native px. */
export const Camera = ({ keys, children }: { keys: Key[]; children: ReactNode }) => {
  const f = useCurrentFrame();
  if (useContext(CaptureCtx)) return <div style={{ position: 'absolute', left: 0, top: 0, width: NW, height: NH }}>{children}</div>;
  const at = keys.map((k) => k.at);
  const pick = (g: (k: Key) => number) => interpolate(f, at, keys.map(g), { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const s = pick((k) => k.s) * BASE;
  // Keep the view inside the stage: never show the black beyond its edges.
  const halfW = WINDOW.w / 2 / s, halfH = WINDOW.h / 2 / s;
  const cx = Math.min(NW - halfW, Math.max(halfW, pick((k) => k.x)));
  const cy = Math.min(NH - halfH, Math.max(halfH, pick((k) => k.y)));
  return (
    <div style={{ position: 'absolute', left: WINDOW.x, top: WINDOW.y, width: WINDOW.w, height: WINDOW.h, overflow: 'hidden', borderRadius: 16, boxShadow: '0 30px 80px -20px rgb(0 0 0 / .8), 0 0 0 1px rgb(255 255 255 / .1)', background: '#000' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: NW, height: NH, transformOrigin: '0 0', transform: `translate(${WINDOW.w / 2 - cx * s}px, ${WINDOW.h / 2 - cy * s}px) scale(${s})` }}>
        {children}
      </div>
    </div>
  );
};
/** Camera key helper: s=1 shows the whole 1200×542 stage (at BASE). */
export const k = (at: number, x: number, y: number, s = 1): Key => ({ at, x, y, s });

export interface Pt { at: number; x: number; y: number }
/** The cursor moves along a curved path and clicks with a press and a ripple. Native coordinates. */
export const Cursor = ({ path, clicks = [] }: { path: Pt[]; clicks?: number[] }) => {
  const f = useCurrentFrame();
  if (useContext(CaptureCtx)) return null;
  let x = path[0].x, y = path[0].y;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    if (f >= a.at && f <= b.at) {
      const t = ramp(f, [a.at, b.at], [0, 1]);
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const bulge = Math.sin(Math.PI * t) * Math.min(60, len * 0.18);
      x = a.x + dx * t + (-dy / len) * bulge;
      y = a.y + dy * t + (dx / len) * bulge;
    } else if (f > b.at) { x = b.x; y = b.y; }
  }
  const clickAt = clicks.find((c) => f >= c - 2 && f <= c + 16);
  const press = clickAt === undefined ? 0 : f < clickAt ? 0 : f < clickAt + 4 ? 1 : 0;
  const ripple = clickAt === undefined || f < clickAt ? -1 : (f - clickAt) / 16;
  const visible = ramp(f, [path[0].at - 6, path[0].at], [0, 1]);
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, opacity: visible, pointerEvents: 'none', zIndex: 50 }}>
      {ripple >= 0 && <div style={{ position: 'absolute', left: -22, top: -22, width: 44, height: 44, borderRadius: '50%', border: '2px solid var(--accent)', opacity: 1 - ripple, transform: `scale(${0.3 + ripple * 1.1})` }} />}
      <svg width="30" height="30" viewBox="0 0 24 24" style={{ position: 'absolute', left: -3, top: -2, transform: `scale(${press ? 0.88 : 1})`, filter: 'drop-shadow(0 2px 3px rgb(0 0 0 / .5))' }}>
        <path d="M5 3l14 8-6 1.6L9.8 19z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </div>
  );
};

/** Opacity + slide for things that enter inside the UI. */
export const In = ({ at, dur = 12, dy = 10, children, style }: { at: number; dur?: number; dy?: number; children: ReactNode; style?: CSSProperties }) => {
  const f = useCurrentFrame();
  return <div style={{ opacity: ramp(f, [at, at + dur], [0, 1]), transform: `translateY(${ramp(f, [at, at + dur], [dy, 0])}px)`, ...style }}>{children}</div>;
};

/** A browser window drawn at native size. */
export const Browser = ({ url, children, extHot }: { url: string; children: ReactNode; extHot?: boolean }) => (
  <div style={{ position: 'absolute', inset: 0 }}>
    <div className="win">
      <div className="bar">
        <div className="dots"><i /><i /><i /></div>
        <div className="url">{url}</div>
        <div className="ext" style={extHot ? { background: 'var(--bg-active)', boxShadow: '0 0 0 2px var(--accent)' } : undefined}><Mark /></div>
      </div>
      {children}
    </div>
  </div>
);
