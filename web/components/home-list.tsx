import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import styles from './home-list.module.css';

/**
 * One section of Home. `raised` marks the ones that wait for the owner's decision; the rest sit
 * straight on the page, on the same text edge.
 */
export function HomeSection({ id, title, count, tool, raised, children }: {
  id: string;
  title: string;
  /** How many rows wait, said once, here. */
  count?: number;
  /** One quiet action or link for the whole section. */
  tool?: ReactNode;
  raised?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-h`} data-raised={raised || undefined}>
      <header className={styles.head}>
        <h2 id={`${id}-h`} className={styles.title}>
          {title}{count !== undefined && <> <span className={styles.total}>{count}</span></>}
        </h2>
        {tool}
      </header>
      {children}
    </section>
  );
}

export function HomeRows({ id, children }: { id?: string; children: ReactNode }) {
  return <ul id={id} className={styles.rows}>{children}</ul>;
}

/** One row in the shared columns: who it is about, what is going on, what the owner can press. */
export function HomeRow({ id, name, sub, href, what, note, act, wide, dated, busy, arrived }: {
  id?: string;
  name: ReactNode;
  sub?: ReactNode;
  /** The job's page, when the row is about a job on the board. */
  href?: string;
  what?: ReactNode;
  /** What the owner needs to read before deciding, under the name. */
  note?: ReactNode;
  act?: ReactNode;
  /** A form the row opened, across all three columns. */
  wide?: ReactNode;
  /** `what` is a date, short enough to stay beside the name on a phone. */
  dated?: boolean;
  busy?: boolean;
  /** Came in since the last visit, so it draws the eye once. */
  arrived?: boolean;
}) {
  return (
    <li id={id} className={styles.row} data-dated={dated || undefined} data-enter={arrived || undefined} aria-busy={busy || undefined}>
      <div className={styles.name}>
        {href ? <Link href={href} className={styles.primary}>{name}</Link> : <span className={styles.primary}>{name}</span>}
        {sub && <span className={styles.secondary}>{sub}</span>}
      </div>
      {what && <div className={styles.what}>{what}</div>}
      {note && <div className={styles.note}>{note}</div>}
      {act && <div className={styles.act}>{act}</div>}
      {wide && <div className={styles.wide}>{wide}</div>}
    </li>
  );
}

/** When a row's mail came, and whether it came since the last visit. */
export function HomeWhen({ isNew, children }: { isNew: boolean; children: ReactNode }) {
  return <span className={styles.when}>{isNew && <span>New</span>}{children}</span>;
}

/** The row's last action: opens what is behind it, such as the whole email. */
export function HomeOpener({ open, panel, label, disabled, onToggle, children }: {
  open: boolean;
  /** The id of what it opens. */
  panel: string;
  /** What it does and to which row, for a screen reader. */
  label: string;
  disabled?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <Button variant="quiet" className={`h-8 gap-1 ${styles.opener}`} data-lead disabled={disabled} aria-expanded={open} aria-controls={open ? panel : undefined} aria-label={label} onClick={onToggle}>
      {children}<ChevronDown size={16} className="icon" aria-hidden />
    </Button>
  );
}
