'use client';

import { useId } from 'react';
import { Icon } from '@shared-ui/icons';
import { useDisclosure } from '@/lib/use-disclosure';
import styles from './job-detail.module.css';

/** A panel closed until asked for, remembered per browser. Its fields stay mounted, so nothing typed is lost. */
export function JobFold({ name, title, children }: { name: string; title: string; children: React.ReactNode }) {
  const { isOpen, setOpen } = useDisclosure('job');
  const open = isOpen(name, false);
  const id = useId();
  return (
    <section className={`${styles.panel} ${styles.rail}`} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        <button type="button" className={styles.foldToggle} aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(name, !open)}>
          <Icon name="chevron" />
          {title}
        </button>
      </h2>
      <div id={`${id}-body`} className={styles.foldBody} hidden={!open}>{children}</div>
    </section>
  );
}
