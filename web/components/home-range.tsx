'use client';

import { useActionState } from 'react';
import { setHomeRangeFormAction } from '@/lib/actions';
import { HOME_RANGES } from '@/lib/home-layout';
import type { HomeLayoutSaveResult, HomeRange as Range } from '@/lib/home-layout';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import styles from './home-range.module.css';

/** The buttons reflect the saved range; a failed save keeps the choice on screen and says why. */
export function HomeRange({ range }: { range: Range }) {
  const [result, action, busy] = useActionState<HomeLayoutSaveResult | null, FormData>(
    (previous, form) => keepDraft(setHomeRangeFormAction(previous, form), { ok: false, message: SAVE_FAILED }),
    null,
  );
  const days = (value: Range) => `${value} ${value === 1 ? 'day' : 'days'}`;

  return (
    <form action={action} className={styles.form} aria-busy={busy || undefined}>
      <div className="segmented" role="group" aria-label="Event range">
        {HOME_RANGES.map((value) => (
          <button key={value} type="submit" name="range" value={value} aria-pressed={range === value} disabled={busy}>
            {days(value)}
          </button>
        ))}
      </div>
      {result && !result.ok && <p role="alert" className="problem">{result.message}</p>}
    </form>
  );
}
