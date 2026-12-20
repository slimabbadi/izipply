import type { Metadata } from 'next';
import { NotFoundCard } from '@/components/not-found-card';
import { PRIVATE_ROBOTS } from '@/lib/site';
import './app.css';
import { RootDocument } from './root-document';

export const metadata: Metadata = { title: 'Page not found – izipply', robots: PRIVATE_ROBOTS };

/**
 * Multiple root layouts mean there is no single layout to wrap an unmatched URL. This file is a
 * full document, with its own style and font imports through `RootDocument`.
 */
export default function GlobalNotFound() {
  return (
    <RootDocument lang="en" ownerAccent>
      <main className="centered">
        <NotFoundCard />
      </main>
    </RootDocument>
  );
}
