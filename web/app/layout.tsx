import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@shared-ui/tokens.css';
import { ACCENT_BOOT_SCRIPT, DEFAULT_ACCENT } from '@shared/accent';
import '@shared-ui/bulk.css';
import './globals.css';
import './bulk.css';
import '@shared-ui/list-tools.css';
import '@shared-ui/accent-picker.css';

export const metadata: Metadata = {
  title: { default: 'Jobfill', template: '%s – Jobfill' },
  description: 'Your job applications and the replies to them.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#0d0c0f', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The boot script may change data-accent before React hydrates, which is not a mismatch to repair.
    <html lang="en" data-accent={DEFAULT_ACCENT} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: ACCENT_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
