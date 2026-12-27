import '@fontsource-variable/geist-mono';
import geistFont from '../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url';
import { ACCENT_BOOT_SCRIPT, DEFAULT_ACCENT } from '@shared/accent';
import type { Accent } from '@shared/accent';
import { AccentCache } from '@/components/accent-cache';
import { HydrationMark } from '@/components/hydration-mark';
import { DemoBanner } from '@/lib/demo/banner';
import { DEMO_COUNTER_SCRIPT } from '@/lib/demo/counter';
import { isDemoMode } from '@/lib/demo/mode';

/**
 * The document shared by every root layout. There are several roots because the public site
 * needs `<html lang>` per locale while the private app is English only, and a nested layout
 * cannot replace the root document (see `web/node_modules/next/dist/docs/.../layout.md`).
 */
export function RootDocument({ lang, ownerAccent = false, accent = null, children }: {
  lang: string;
  /** Takes the owner's accent. The public site has no picker and keeps the default. */
  ownerAccent?: boolean;
  /**
   * The accent the owner chose, read on the server, so the first paint has it. Null when there is none to read:
   * signed out, or never picked. The script then applies the copy this browser keeps, or teal.
   */
  accent?: Accent | null;
  children: React.ReactNode;
}) {
  const fromServer = ownerAccent && accent !== null;
  const fromBrowser = ownerAccent && accent === null;
  return (
    // The boot script may change data-accent before React hydrates, which is not a mismatch to repair.
    <html lang={lang} data-accent={fromServer ? accent : DEFAULT_ACCENT} suppressHydrationWarning={fromBrowser}>
      <head>
        <link rel="preload" href={geistFont} as="font" type="font/woff2" crossOrigin="anonymous" />
        {fromBrowser && <script dangerouslySetInnerHTML={{ __html: ACCENT_BOOT_SCRIPT }} />}
        {isDemoMode() && <script dangerouslySetInnerHTML={{ __html: DEMO_COUNTER_SCRIPT }} />}
      </head>
      <body>
        {isDemoMode() && <DemoBanner />}
        {fromServer && <AccentCache accent={accent} />}
        {children}
        <HydrationMark />
      </body>
    </html>
  );
}
