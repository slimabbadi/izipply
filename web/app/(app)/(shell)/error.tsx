'use client';

import { Button } from '@/components/ui/button';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div className="content narrow">
      <section className="empty">
        <h1>Your jobs couldn’t be loaded</h1>
        <p>Nothing is lost. The database may be unreachable.</p>
        <div className="row"><Button type="button" variant="primary" onClick={reset}>Try again</Button></div>
      </section>
    </div>
  );
}
