import type { Metadata, Viewport } from 'next';
import { APP_TITLE, PRIVATE_ROBOTS } from '@/lib/site';
import { RootDocument } from '../root-document';

// The private app, its sign-in page and the API are not for search engines.
export const metadata: Metadata = {
  title: APP_TITLE,
  description: 'Your job applications and the replies to them.',
  robots: PRIVATE_ROBOTS,
};
export const viewport: Viewport = { themeColor: '#0d0c0f', colorScheme: 'dark' };

export default function AppRootLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument lang="en" ownerAccent>{children}</RootDocument>;
}
