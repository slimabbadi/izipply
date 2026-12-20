import type { Metadata, Viewport } from 'next';
import { readAccent } from '@/lib/accent-store';
import { viewer } from '@/lib/auth';
import { db } from '@/lib/db';
import { APP_TITLE, PRIVATE_ROBOTS } from '@/lib/site';
import '../app.css';
import { RootDocument } from '../root-document';

// The private app, its sign-in page and the API are not for search engines.
export const metadata: Metadata = {
  title: APP_TITLE,
  description: 'Your job applications and the replies to them.',
  robots: PRIVATE_ROBOTS,
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'izipply', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { themeColor: '#0d0c0f', colorScheme: 'dark', viewportFit: 'cover' };

export default async function AppRootLayout({ children }: { children: React.ReactNode }) {
  // Only the owner's session reads the stored choice; the sign-in page keeps this browser's copy.
  const stored = (await viewer()) === 'owner' ? await readAccent(db) : null;
  return <RootDocument lang="en" ownerAccent accent={stored?.value ?? null}>{children}</RootDocument>;
}
