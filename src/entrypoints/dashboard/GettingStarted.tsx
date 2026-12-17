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
  const progress = onboardingProgress(data);

  if (dismissed || progress.complete) return null;

  function dismiss() {
    setFailed(false);
    onDismissed(true);
    browser.storage.local.set({ [ONBOARDING_DISMISSED_KEY]: true }).catch((error: unknown) => {
      console.error('izipply: checklist dismiss:', error);
      onDismissed(false);
      setFailed(true);
    });
  }

  const percent = Math.round((progress.done / progress.steps.length) * 100);

  return (
    <section className="getting-started panel" aria-labelledby="getting-started-h">
      <header className="getting-started-head">
        <div>
          <h2 id="getting-started-h">Get started</h2>
        </div>
        <p className="getting-started-count">{progress.done} of {progress.steps.length} done</p>
        <button className="btn quiet" type="button" onClick={dismiss}>Dismiss</button>
      </header>
      <div
        className="getting-started-progress"
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={progress.steps.length}
        aria-valuenow={progress.done}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      {failed && <p className="problem" role="alert">Couldn’t dismiss. Try again.</p>}
      <ol className="getting-started-steps">
        {progress.steps.map((step) => (
          <li key={step.label} className="getting-started-step" data-done={step.done || undefined}>
            <span className="getting-started-mark" aria-hidden="true">
              {step.done && <Icon name="check" size={12} />}
            </span>
            <div>
              <p>
                <strong>{step.label}</strong>{' '}
                <span className="sr-only">{step.done ? 'done' : 'to do'}</span>
              </p>
            </div>
            {!step.done && <a className="btn" href={step.href}>{step.action}</a>}
          </li>
        ))}
      </ol>
    </section>
  );
}
