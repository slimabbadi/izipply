import '@fontsource-variable/geist-mono';
// @ts-expect-error -- Next resolves the font asset URL at build time.
import geistFont from '../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url';
import '@shared-ui/tokens.css';
import { ACCENT_BOOT_SCRIPT, DEFAULT_ACCENT } from '@shared/accent';
import type { Accent } from '@shared/accent';
import { AccentCache } from '@/components/accent-cache';
import { HydrationMark } from '@/components/hydration-mark';
import { DemoBanner } from '@/lib/demo/banner';
import { isDemoMode } from '@/lib/demo/mode';
import '@shared-ui/btn.css';
import '@shared-ui/status-chip.css';
import '@shared-ui/status-select.css';
import '@shared-ui/setting.css';
import '@shared-ui/stat.css';
import '@shared-ui/empty.css';
import '@shared-ui/sidebar.css';
import '@shared-ui/bulk.css';
import './globals.css';
import './bulk.css';
import '@shared-ui/list-tools.css';
import '@shared-ui/accent-picker.css';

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
