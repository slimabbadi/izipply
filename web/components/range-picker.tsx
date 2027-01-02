'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import styles from '@/app/(app)/(shell)/analytics/analytics.module.css';
import { Button } from '@/components/ui/button';

/**
 * The four ranges and Custom in one row. Custom opens the two dates beside them, and they stay open while a custom
 * range is on, so the row always says which. Closed, the button names the range instead.
 */
export function RangePicker({ presets, from, to, today, label }: {
  presets: { label: string; href: string; current: boolean }[];
  from: string;
  to: string;
  today: string;
  /** The range in words, for the closed button. */
  label: string;
}) {
  const custom = !presets.some((preset) => preset.current);
  const [open, setOpen] = useState(custom);
  const form = useId();
  return (
    <div className={styles.controls}>
      <nav className={styles.presets} aria-label="Quick ranges">
        {presets.map((preset) => (
          <Link key={preset.label} href={preset.href} aria-current={preset.current ? 'true' : undefined}>{preset.label}</Link>
        ))}
        <button type="button" aria-expanded={open} aria-controls={open ? form : undefined} data-on={custom || undefined} onClick={() => setOpen(!open)}>
          {custom && !open ? `Custom: ${label}` : 'Custom'}
        </button>
      </nav>
      {open && (
        <form id={form} className={styles.range} method="get" action="/analytics" aria-label="Date range">
          <label><span>From</span><input type="date" name="from" defaultValue={from} max={today} /></label>
          <label><span>To</span><input type="date" name="to" defaultValue={to} max={today} /></label>
          <Button type="submit">Show</Button>
        </form>
      )}
    </div>
  );
}
