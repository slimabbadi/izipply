import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import styles from './home-list.module.css';

/**
 * One section of Home. `raised` marks the ones that wait for the owner's decision; the rest sit
 * straight on the page, on the same text edge.
 */
export function HomeSection({ id, title, count, by, tool, raised, children }: {
  id: string;
  title: string;
  /** How many rows wait, said once, here. */
  count?: number;
  /** Who sent all of it, when that is one name. */
  by?: string;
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
        {by && <span className={styles.by}>From {by}</span>}
        {tool}
      </header>
      {children}
    </section>
  );
}

/** One decision on one line: who it is about, the move, when it came, what the owner can press. */
export function HomeRow({ id, name, sub, href, what, when, note, act, wide, busy, arrived }: {
  id?: string;
  name: ReactNode;
  sub?: ReactNode;
  /** The job's page, when the row is about a job on the board. */
  href?: string;
  what?: ReactNode;
  when?: ReactNode;
  /** What the owner needs to read before deciding, under the line. */
  note?: ReactNode;
  /** Quiet actions first, the main one last, so it sits on the section's right edge. */
  act?: ReactNode;
  /** A form the row opened, across all columns. */
  wide?: ReactNode;
  busy?: boolean;
  /** Came in since the last visit, so it draws the eye once. */
  arrived?: boolean;
}) {
  return (
    <li id={id} className={styles.row} data-enter={arrived || undefined} aria-busy={busy || undefined}>
      <div className={styles.name}>
        {href ? <Link href={href} className={styles.primary}>{name}</Link> : <span className={styles.primary}>{name}</span>}
        {sub && <span className={styles.secondary}>{sub}</span>}
      </div>
      {what && <div className={styles.what}>{what}</div>}
      {when && <div className={styles.at}>{when}</div>}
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
    <Button variant="quiet" className={`h-8 gap-1 ${styles.opener}`} disabled={disabled} aria-expanded={open} aria-controls={open ? panel : undefined} aria-label={label} onClick={onToggle}>
      {children}<ChevronDown size={16} className="icon" aria-hidden />
    </Button>
  );
}
