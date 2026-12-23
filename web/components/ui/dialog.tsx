'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import styles from './dialog.module.css';

/**
 * A modal over the page: a title, one line on what it does, the content, and its buttons. The element stays
 * in the page, so closing it gives the focus back to the button that opened it. While `busy` it can't be left.
 */
export function Dialog({ open, titleId, title, hint, busy, onClose, foot, children }: {
  open: boolean;
  titleId: string;
  title: ReactNode;
  hint?: ReactNode;
  busy?: boolean;
  onClose: () => void;
  foot: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A drag let go outside the dialog also clicks the backdrop, so only a press that began there closes it.
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const element = dialog.current;
    if (!element || element.open === open) return;
    if (open) element.showModal();
    else element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // Chromium closes on a second Escape whatever onCancel says, so the state follows, or a busy dialog comes back.
      onClose={(event) => {
        if (!open) return;
        if (busy) event.currentTarget.showModal();
        else onClose();
      }}
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedBackdrop.current && !busy) onClose();
      }}
    >
      {open && (
        <div className={styles.body}>
          <header>
            <h2 id={titleId} className={styles.title}>{title}</h2>
            {hint && <p className={styles.hint}>{hint}</p>}
          </header>
          {children}
          <div className={styles.foot}>{foot}</div>
        </div>
      )}
    </dialog>
  );
}
