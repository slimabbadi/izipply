/**
 * The approved round-4 "Nest" mark and wordmark. The mark sits on its own 64-unit grid and the
 * wordmark is outlined Geist 580; the lockup keeps the drawn gap between them. Every path is
 * `currentColor` so a surface decides the colour: the app tints the mark with the accent theme.
 * The plain files in `src/ui/brand/` are the same drawings, for the README and for the icon set.
 */
const MARK = 'M19 8H30A26 26 0 0 0 56 34V45A11 11 0 0 1 45 56H19A11 11 0 0 1 8 45V19A11 11 0 0 1 19 8ZM37 8H45A11 11 0 0 1 56 19V27A19 19 0 0 1 37 8Z';
const WORDMARK = 'M71.4 -0 V-533.6 H195 V-0ZM69 -606.2 V-717.8 H197.3 V-606.2ZM298.3 -0 V-104.2 L609.5 -436.9 H309.7 V-533.6 H754.4 V-429.4 L440.3 -96.7 H762.1 V-0ZM865.4 -0 V-533.6 H989 V-0ZM863 -606.2 V-717.8 H991.3 V-606.2ZM1109.4 150 V-533.6 H1227.3 L1230 -420 L1217.7 -425.6 Q1237.7 -484.2 1283.3 -514.9 Q1328.9 -545.6 1389.5 -545.6 Q1466 -545.6 1516.3 -507.7 Q1566.6 -469.8 1591.7 -406.6 Q1616.7 -343.4 1616.7 -266.8 Q1616.7 -190.6 1591.5 -127.2 Q1566.3 -63.8 1515.8 -25.9 Q1465.3 12 1388.8 12 Q1348.9 12 1314.3 -2.2 Q1279.7 -16.4 1255.2 -42.1 Q1230.7 -67.8 1220.6 -102.9 L1233 -113.3 V150ZM1361 -89.2 Q1420.3 -89.2 1454.5 -136.4 Q1488.8 -183.5 1488.8 -266.8 Q1488.8 -350.1 1454.5 -397.2 Q1420.3 -444.4 1361 -444.4 Q1321.5 -444.4 1292.8 -424.5 Q1264.2 -404.7 1248.6 -365 Q1233 -325.3 1233 -266.8 Q1233 -208.3 1248.3 -168.6 Q1263.6 -128.9 1292.5 -109.1 Q1321.5 -89.2 1361 -89.2ZM1715.4 150 V-533.6 H1833.3 L1836 -420 L1823.7 -425.6 Q1843.7 -484.2 1889.3 -514.9 Q1934.9 -545.6 1995.5 -545.6 Q2072 -545.6 2122.3 -507.7 Q2172.6 -469.8 2197.7 -406.6 Q2222.7 -343.4 2222.7 -266.8 Q2222.7 -190.6 2197.5 -127.2 Q2172.3 -63.8 2121.8 -25.9 Q2071.3 12 1994.8 12 Q1954.9 12 1920.3 -2.2 Q1885.7 -16.4 1861.2 -42.1 Q1836.7 -67.8 1826.6 -102.9 L1839 -113.3 V150ZM1967 -89.2 Q2026.3 -89.2 2060.5 -136.4 Q2094.8 -183.5 2094.8 -266.8 Q2094.8 -350.1 2060.5 -397.2 Q2026.3 -444.4 1967 -444.4 Q1927.5 -444.4 1898.8 -424.5 Q1870.2 -404.7 1854.6 -365 Q1839 -325.3 1839 -266.8 Q1839 -208.3 1854.3 -168.6 Q1869.6 -128.9 1898.5 -109.1 Q1927.5 -89.2 1967 -89.2ZM2317.4 -0 V-717.8 H2441 V-0ZM2499.3 -533.6 L2628 -533.6 L2764.8 -135.5 L2894.5 -533.6 L3023.2 -533.6 L2780.8 150 L2629.7 150 L2690 -20.1 L2726.2 -20.1Z';

/** The mark alone, for a tile or wherever the wordmark would make the row too wide. */
export function Mark() {
  return (
    <svg className="mark" viewBox="4 4 56 56" aria-hidden="true">
      <path fill="currentColor" d={MARK} />
    </svg>
  );
}

/** The outlined wordmark alone. */
export function Wordmark() {
  return (
    <svg className="wordmark-art" viewBox="0 -718 2954.24 868" aria-hidden="true">
      <path fill="currentColor" transform="translate(-69 0)" d={WORDMARK} />
    </svg>
  );
}

/**
 * The drawn lockup: the mark and the wordmark spaced exactly as approved. Both paths stay
 * `currentColor`; a surface colours the mark and the wordmark separately when it needs to.
 */
export function Lockup({ className = 'brand-lockup' }: { className?: string } = {}) {
  return (
    <svg className={className} viewBox="0 -750 3984.24 900" aria-hidden="true">
      <g transform="translate(0 -750) scale(13.57) translate(-4 -4)">
        <path className="brand-lockup-mark" fill="currentColor" d={MARK} />
      </g>
      <g transform="translate(1030 0)">
        <path className="brand-lockup-word" fill="currentColor" transform="translate(-69 0)" d={WORDMARK} />
      </g>
    </svg>
  );
}
