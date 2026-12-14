import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@shared-ui/tokens.css';
import { ACCENT_BOOT_SCRIPT, DEFAULT_ACCENT } from '@shared/accent';
import '@shared-ui/btn.css';
import '@shared-ui/status-chip.css';
import '@shared-ui/status-select.css';
import '@shared-ui/setting.css';
import '@shared-ui/stat.css';
import '@shared-ui/empty.css';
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
export function RootDocument({ lang, ownerAccent = false, children }: {
  lang: string;
  /** Applies the accent stored in this browser. The public site has no picker and keeps the default. */
  ownerAccent?: boolean;
  children: React.ReactNode;
}) {
  return (
    // The boot script may change data-accent before React hydrates, which is not a mismatch to repair.
    <html lang={lang} data-accent={DEFAULT_ACCENT} suppressHydrationWarning={ownerAccent}>
      {ownerAccent && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: ACCENT_BOOT_SCRIPT }} />
        </head>
      )}
      <body>{children}</body>
    </html>
  );
}
