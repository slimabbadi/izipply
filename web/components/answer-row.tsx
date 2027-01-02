import Link from 'next/link';
import type { ReactNode } from 'react';
import home from './home-list.module.css';
import styles from './answer-row.module.css';

/** One job with its answer: who, the trail, what it says or what comes next, and what the owner can press. */
export function AnswerRow({ id, name, sub, href, trail, children, act, wide, busy, arrived }: {
  id?: string;
  name: ReactNode;
  sub?: ReactNode;
  href?: string;
  trail: ReactNode;
  children: ReactNode;
  act?: ReactNode;
  /** What the row opened, under it. */
  wide?: ReactNode;
  busy?: boolean;
  arrived?: boolean;
}) {
  return (
    <li id={id} className={`${styles.row} ${home.arrives}`} data-enter={arrived || undefined} aria-busy={busy || undefined}>
      <div className={styles.name}>
        {href ? <Link href={href}>{name}</Link> : <strong>{name}</strong>}
        {sub && <span>{sub}</span>}
      </div>
      <div className={styles.trail}>{trail}</div>
      <div className={styles.says}>{children}</div>
      {act && <div className={styles.act} data-act>{act}</div>}
      {wide && <div className={styles.wide}>{wide}</div>}
    </li>
  );
}
