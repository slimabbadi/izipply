import type { Metadata } from 'next';
import { NotFoundCard } from '@/components/not-found-card';
import { RootDocument } from './root-document';

export const metadata: Metadata = { title: 'Page not found – izipply', robots: { index: false, follow: false } };

/**
 * Multiple root layouts mean there is no single layout to wrap an unmatched URL. This file is a
 * full document, with its own style and font imports through `RootDocument`.
 */
export default function GlobalNotFound() {
  return (
    <RootDocument lang="en">
      <main className="centered">
        <NotFoundCard />
      </main>
    </RootDocument>
  );
}
