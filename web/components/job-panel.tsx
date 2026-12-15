'use client';

import { useId, useState } from 'react';
import { Icon } from '@shared-ui/icons';
import { useDisclosure } from '@/lib/use-disclosure';
import styles from './job-panel.module.css';

type Actions = React.ReactNode | ((open: () => void) => React.ReactNode);

/**
 * A collapsible job-page panel. The heading is a button with aria-expanded, the open state is
 * remembered per browser, and the body stays mounted while closed so forms keep what was typed.
 * An action can ask for the panel to open first, so editing never starts inside a closed section.
 */
export function JobPanel({ name, title, titleId, defaultOpen = true, toggleLabel, actions, className, children }: {
  name: string;
  title: string;
  titleId?: string;
  defaultOpen?: boolean;
  /** When the panel also contains a control named after its title, name its fold button differently. */
  toggleLabel?: string;
  actions?: Actions;
  className?: string;
  children: React.ReactNode;
}) {
  const { isOpen, setOpen } = useDisclosure('job');
  const [temporaryOpen, setTemporaryOpen] = useState<boolean>();
  const open = temporaryOpen ?? isOpen(name, defaultOpen);
  const generated = useId();
  const headingId = titleId ?? `${generated}-title`;
  const bodyId = `${generated}-body`;
  const toggle = (next: boolean) => setTemporaryOpen(setOpen(name, next) ? undefined : next);
  const openPanel = () => toggle(true);
  const renderedActions = typeof actions === 'function' ? actions(openPanel) : actions;
  return (
    <section className={`panel ${styles.panel}${className ? ` ${className}` : ''}`} aria-labelledby={headingId}>
      <header className={styles.head}>
        <h2 id={headingId} className="panel-title" aria-label={title}>
          <button
            type="button"
            className={styles.toggle}
            aria-label={toggleLabel}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => toggle(!open)}
          >
            <Icon name="chevron" />
            <span>{title}</span>
          </button>
        </h2>
        {renderedActions}
      </header>
      <div id={bodyId} className={styles.body} hidden={!open}>{children}</div>
    </section>
  );
}
