import Link from 'next/link';
import { REPO_URL } from '@/lib/site';
import { Wordmark } from './chrome';

/**
 * An address the public site doesn't have. Next passes this file no params, and a wrong address seldom says which
 * language its reader wants, so the page offers both.
 */
export default function SiteNotFound() {
  return (
    <main id="content" className="lp-wrap lp-legal">
      <Link href="/en" className="lp-brand" aria-label="izipply home"><Wordmark /></Link>
      <h1>This page doesn’t exist.</h1>
      <div className="lp-legal-body">
        <p>Check the address, or start from the <Link href="/en">izipply home page</Link>. The code and guides are <a href={REPO_URL}>on GitHub</a>.</p>
        <p lang="de">Diese Seite gibt es nicht. Hier geht es zur <Link href="/de" hrefLang="de">deutschen Startseite</Link>.</p>
      </div>
    </main>
  );
}
