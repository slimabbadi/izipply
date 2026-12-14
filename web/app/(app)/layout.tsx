import type { Metadata, Viewport } from 'next';
import { APP_TITLE } from '@/lib/site';
import { RootDocument } from '../root-document';

// The private app, its sign-in page and the API are not for search engines.
export const metadata: Metadata = {
  title: APP_TITLE,
  description: 'Your job applications and the replies to them.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#08090a', colorScheme: 'dark' };

export default function AppRootLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument lang="en">{children}</RootDocument>;
}
