import { useState } from 'react';
import { browser } from 'wxt/browser';
import { Icon } from '@/ui/icons';
import { onboardingProgress, ONBOARDING_DISMISSED_KEY } from '@/lib/onboarding';
import type { StoreData } from '@/ui/useStore';

/**
 * A lightweight first-run checklist over the dashboard. Steps reflect stored progress, and closing it
 * writes a local-only flag in extension storage so it stays closed on every page of the dashboard.
 */
export function GettingStarted({ data, dismissed, onDismissed }: {
  data: StoreData;
  dismissed: boolean;
  onDismissed: (dismissed: boolean) => void;
}) {
  const [failed, setFailed] = useState(false);
  const { steps, done, complete } = onboardingProgress(data);

  if (dismissed || complete) return null;

  function dismiss() {
    setFailed(false);
    onDismissed(true);
    browser.storage.local.set({ [ONBOARDING_DISMISSED_KEY]: true }).catch((error: unknown) => {
      console.error('izipply: checklist dismiss:', error);
      onDismissed(false);
      setFailed(true);
    });
  }

  return (
    <section className="getting-started panel" aria-labelledby="getting-started-h">
      <header className="getting-started-head">
        <h2 id="getting-started-h">Get started</h2>
        <p className="getting-started-count">{done} of {steps.length} done</p>
        <button className="btn quiet" onClick={dismiss}>Dismiss</button>
      </header>
      <div
        className="getting-started-progress"
        role="progressbar"
        aria-label="Progress"
        aria-valuemax={steps.length}
        aria-valuenow={done}
      >
        <span style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
      </div>
      {failed && <p className="problem" role="alert">Couldn’t dismiss. Try again.</p>}
      <ol className="getting-started-steps">
        {steps.map(({ label, done: stepDone, href, action }) => (
          <li key={label} className="getting-started-step" data-done={stepDone || undefined}>
            <span className="getting-started-mark">
              {stepDone && <Icon name="check" size={12} />}
            </span>
            <strong>{label}</strong>
            <span className="sr-only">{stepDone ? 'done' : 'to do'}</span>
            {!stepDone && <a className="btn" href={href}>{action}</a>}
          </li>
        ))}
      </ol>
    </section>
  );
}
