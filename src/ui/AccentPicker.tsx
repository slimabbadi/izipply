import { useId, useState, useSyncExternalStore } from 'react';
import { ACCENTS, toAccent } from '../lib/accent';
import type { Accent } from '../lib/accent';

/** The accent on <html> is the one on screen, whoever set it, so it is the picker's value. */
function subscribe(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ['data-accent'] });
  return () => observer.disconnect();
}

/**
 * The accent colour, as a radio group of swatches. A choice shows at once; `save` keeps it in this browser and
 * rejects when it can't.
 */
export function AccentPicker({ save }: { save: (accent: Accent) => Promise<void> }) {
  const name = useId();
  // Null on the server: it can't know the stored choice, so it checks no swatch.
  const current = useSyncExternalStore(subscribe, () => toAccent(document.documentElement.dataset.accent), () => null);
  const [problem, setProblem] = useState('');

  function pick(accent: Accent) {
    document.documentElement.dataset.accent = accent;
    setProblem('');
    save(accent).catch((error) => {
      console.error('Jobfill: could not save the accent colour:', error);
      setProblem('This browser couldn’t save your colour, so it will reset when you reload. Try again.');
    });
  }

  return (
    <>
      <fieldset className="accents">
        <legend>Accent colour</legend>
        {ACCENTS.map((accent) => (
          <label className="accent-choice" key={accent.id}>
            <input type="radio" name={name} value={accent.id} checked={current === accent.id} onChange={() => pick(accent.id)} />
            <span className="accent-swatch" data-accent={accent.id} aria-hidden="true" />
            {accent.name}
          </label>
        ))}
      </fieldset>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </>
  );
}
