import type { ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { launch } from '@/lib/tasks';
import { Lockup } from '@/ui/brand';
import { useConsent } from '@/ui/useConsent';

/** Mounts the popup or side panel only once the owner agreed, so nothing asks the page before. Until then it leads to the welcome page. */
export function ConsentGate({ mode, children }: { mode: 'popup' | 'sidepanel'; children: ReactNode }) {
  const agreed = useConsent();
  if (agreed === null) return null;
  if (agreed) return children;

  function openWelcome() {
    launch('opening the welcome page', () => browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html#welcome') }));
    if (mode === 'popup') window.close();
  }

  return (
    <div className="next-step" data-state="consent">
      <header className="next-head">
        <span className="next-mark">
          <Lockup />
          <span className="sr-only">izipply</span>
        </span>
      </header>
      <main className="next-content">
        <div className="next-body">
          <h1 className="next-say">izipply hasn’t started yet</h1>
          <p className="next-sub">It reads and saves nothing until you agree on the welcome page.</p>
          <div className="next-actions">
            <button className="btn primary next-primary" type="button" onClick={openWelcome}>Open welcome page</button>
          </div>
        </div>
      </main>
    </div>
  );
}
