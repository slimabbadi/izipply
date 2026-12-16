'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { saveHomeLayoutAction, resetHomeLayoutAction } from '@/lib/actions';
import { HOME_WIDGET_META } from '@/lib/home-layout';
import type { HomeLayout, HomeWidgetId } from '@/lib/home-layout';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import { useNotice } from '@/components/notice';
import styles from './home-customize.module.css';

/**
 * Turns Home widgets on or off and changes their order without dragging. The choice is saved on
 * the server, so it follows the owner to another browser and stays out of sync and exports.
 */
export function HomeCustomize({ layout }: { layout: HomeLayout }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<HomeLayout>(layout);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const notice = useNotice();
  const router = useRouter();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
    };
  }, [open]);

  const show = () => {
    setDraft(layout);
    setError('');
    setOpen(true);
  };

  const toggle = (id: HomeWidgetId) => {
    setDraft((current) => ({
      ...current,
      widgets: current.widgets.map((widget) => (widget.id === id ? { ...widget, on: !widget.on } : widget)),
    }));
  };

  const move = (index: number, delta: -1 | 1) => {
    setDraft((current) => {
      const at = index + delta;
      if (at < 0 || at >= current.widgets.length) return current;
      const widgets = [...current.widgets];
      const [item] = widgets.splice(index, 1);
      if (!item) return current;
      widgets.splice(at, 0, item);
      return { ...current, widgets };
    });
  };

  const save = () => {
    if (busy) return;
    setError('');
    start(async () => {
      const result = await keepDraft(saveHomeLayoutAction(draft), { ok: false, message: SAVE_FAILED } as const);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      notice('Home layout saved.');
      router.refresh();
    });
  };

  const reset = () => {
    if (busy) return;
    setError('');
    start(async () => {
      const result = await keepDraft(resetHomeLayoutAction(), { ok: false, message: SAVE_FAILED } as const);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDraft(result.layout);
      notice('Home layout reset.');
      router.refresh();
    });
  };

  return (
    <>
      <button type="button" className="btn" onClick={show}>Customize</button>
      {open && (
        <dialog
          ref={dialog}
          className={styles.dialog}
          aria-labelledby={titleId}
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) setOpen(false);
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setOpen(false);
          }}
        >
          <div className={styles.body}>
            <div className={styles.head}>
              <h2 id={titleId} className={styles.title}>Customize Home</h2>
              <button type="button" className="btn quiet" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className={styles.intro}>Choose what shows on Home and the order of the widgets. Use Move up and Move down.</p>
            <ul className={styles.list}>
              {draft.widgets.map((widget, index) => {
                const meta = HOME_WIDGET_META[widget.id];
                return (
                  <li key={widget.id} className={styles.item} data-widget={widget.id}>
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={widget.on}
                        aria-label={meta.label}
                        disabled={busy}
                        onChange={() => toggle(widget.id)}
                      />
                      <span className={styles.text}>
                        <strong>{meta.label}</strong>
                        <span>{meta.description}</span>
                      </span>
                    </label>
                    <div className={styles.moves}>
                      <button
                        type="button"
                        className="btn quiet"
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        className="btn quiet"
                        disabled={busy || index === draft.widgets.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        Move down
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {error && <p role="alert" className="problem">{error}</p>}
            <div className={styles.foot}>
              <button type="button" className="btn" disabled={busy} onClick={reset}>Reset to default</button>
              <span className={styles.actions}>
                <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
                <button type="button" className="btn primary" disabled={busy} onClick={save}>
                  {busy ? 'Saving…' : 'Save layout'}
                </button>
              </span>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
