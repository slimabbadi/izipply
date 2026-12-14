import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@shared-ui/tokens.css';
import '@shared-ui/bulk.css';
import './globals.css';
import './bulk.css';
import '@shared-ui/list-tools.css';

/**
 * The document shared by every root layout. There are several roots because the public site
 * needs `<html lang>` per locale while the private app is English only, and a nested layout
 * cannot replace the root document (see `web/node_modules/next/dist/docs/.../layout.md`).
 */
export function RootDocument({ lang, children }: { lang: string; children: React.ReactNode }) {
  return (
    <html lang={lang}>
      <body>{children}</body>
    </html>
  );
}
