'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import styles from './home-list.module.css';

/**
 * The rows of one Home section. Saving disables the button that was pressed and then drops its row, and the browser
 * loses the keyboard focus each time. The list gives it back: to the button when the row stays, else to the row that
 * took its place. The row gets it, not its button, so a held Enter can't confirm the next one.
 */
export function HomeRows({ id, children }: { id?: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const ul = list.current;
    if (!ul) return;
    let held: { button: HTMLButtonElement; row: Element; index: number } | null = null;
    const adrift = () => !document.activeElement || document.activeElement === document.body;
    const focus = (element: HTMLElement) => {
      if (!element.matches('button, a')) element.tabIndex = -1;
      element.focus();
    };
    const hold = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      const row = button?.closest('li');
      held = button && row?.parentElement === ul ? { button, row, index: [...ul.children].indexOf(row) } : null;
    };
    const settle = () => {
      if (!held) return;
      const { button, row, index } = held;
      if (row.isConnected) {
        if (button.disabled) return;
        held = null;
        if (button.isConnected && adrift()) focus(button);
        return;
      }
      const next = ul.children[Math.min(index, ul.children.length - 1)];
      if (!next) return;
      held = null;
      if (adrift() && next instanceof HTMLElement) focus(next);
    };
    const observer = new MutationObserver(settle);
    observer.observe(ul, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    ul.addEventListener('click', hold, true);
    return () => {
      observer.disconnect();
      ul.removeEventListener('click', hold, true);
      // The last row took the whole section with it.
      const heading = document.querySelector<HTMLElement>('main h1');
      if (held && heading && adrift()) focus(heading);
    };
  }, []);
  return <ul ref={list} id={id} className={styles.rows}>{children}</ul>;
}
