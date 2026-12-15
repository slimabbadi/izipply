'use client';

import { JobPanel } from '@/components/job-panel';
import styles from './job-detail.module.css';

/** A panel closed until asked for, remembered per browser. Its fields stay mounted, so nothing typed is lost. */
export function JobFold({ name, title, children }: { name: string; title: string; children: React.ReactNode }) {
  return (
    <JobPanel name={name} title={title} defaultOpen={false} className={styles.rail}>
      {children}
    </JobPanel>
  );
}
