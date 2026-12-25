// Draws the shared Icon set (src/ui/icons.tsx) from Lucide: each icon's shapes become one SVG path on Lucide's 24px
// grid, so the extension shows Lucide's icons without the lucide-react runtime, which its size budget cannot hold.
//   node scripts/lucide-icon-paths.mjs   # prints the PATHS entries to paste into src/ui/icons.tsx
// tests/icons.test.ts fails when icons.tsx no longer matches this output.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The app's icon names and the Lucide icon each one draws. The web app imports the same icons from lucide-react. */
export const LUCIDE_NAMES = {
  today: 'inbox', board: 'square-kanban', calendar: 'calendar', analytics: 'chart-column', settings: 'settings',
  plus: 'plus', search: 'search', external: 'external-link', back: 'chevron-left', mail: 'mail', upload: 'upload',
  chevron: 'chevron-right', user: 'user', answers: 'message-square-text', tools: 'wrench', send: 'send',
  swap: 'arrow-right-left', chat: 'message-square', mic: 'mic', bell: 'bell', flag: 'flag', note: 'sticky-note',
  check: 'check', close: 'x', undo: 'undo-2', trash: 'trash', grip: 'grip-vertical',
  panel: 'panel-right', menu: 'ellipsis',
  fresh: 'circle', save: 'bookmark', place: 'map-pin', file: 'file-text', fill: 'list-checks',
};

const n = (value) => Number(value ?? 0);
const round = (value) => +value.toFixed(3);

/** One Lucide shape as path data that stays correct when joined after another shape. */
export function shapeToPath([tag, a]) {
  if (tag === 'path') {
    // A path's first move is absolute even when written lowercase. Joined after another shape it would be relative,
    // and the pairs after it are relative line-tos, so the move becomes absolute and those pairs get an explicit l.
    // eslint-disable-next-line regexp/no-super-linear-backtracking -- reads the installed icon package, whose paths are short
    const move = /^m\s*(-?[\d.]+)[\s,]*(-?[\d.]+)(.*)$/s.exec(a.d);
    if (!move) return a.d;
    const rest = move[3].trim();
    return `M${move[1]} ${move[2]}${/^[-\d.]/.test(rest) ? `l${rest}` : rest}`;
  }
  if (tag === 'circle') {
    const cx = n(a.cx), cy = n(a.cy), r = n(a.r);
    return `M${round(cx - r)} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  }
  if (tag === 'line') return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
  if (tag === 'polyline' || tag === 'polygon') {
    const p = a.points.trim().split(/[\s,]+/);
    let d = `M${p[0]} ${p[1]}`;
    for (let i = 2; i < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
    return tag === 'polygon' ? `${d}Z` : d;
  }
  if (tag === 'rect') {
    const x = n(a.x), y = n(a.y), w = n(a.width), h = n(a.height), r = Math.min(n(a.rx ?? a.ry), w / 2, h / 2);
    if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`;
    const iw = round(w - 2 * r), ih = round(h - 2 * r);
    return `M${x + r} ${y}h${iw}a${r} ${r} 0 0 1 ${r} ${r}v${ih}a${r} ${r} 0 0 1 ${-r} ${r}h${-iw}a${r} ${r} 0 0 1 ${-r} ${-r}v${-ih}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
  }
  throw new Error(`lucide-icon-paths: no conversion for <${tag}>`);
}

/** The PATHS entries, one line per icon, read from the web app's lucide-react. */
export async function iconPathLines() {
  const require = createRequire(new URL('../web/package.json', import.meta.url));
  const esm = join(dirname(require.resolve('lucide-react')), '../esm/icons');
  const lines = [];
  for (const [name, file] of Object.entries(LUCIDE_NAMES)) {
    const { __iconData } = await import(pathToFileURL(join(esm, `${file}.mjs`)).href);
    lines.push(`  ${name}: '${__iconData.node.map(shapeToPath).join('')}', // ${file}`);
  }
  return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log((await iconPathLines()).join('\n'));
