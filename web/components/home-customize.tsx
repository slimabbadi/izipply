'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { Icon } from '@shared-ui/icons';
import { saveHomeLayoutAction, resetHomeLayoutAction } from '@/lib/actions';
import { HOME_WIDGET_META } from '@/lib/home-layout';
import type { HomeLayout, HomeWidgetId } from '@/lib/home-layout';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import { useNotice } from '@/components/notice';
import styles from './home-customize.module.css';

/**
 * Turns Home widgets on or off and changes their order by dragging the handle, or with the arrow keys
 * on the focused handle. The choice is saved on the server, so it follows the owner to another
 * browser and stays out of sync and exports.
 */
export function HomeCustomize({ layout }: { layout: HomeLayout }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<HomeLayout>(layout);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const [dragging, setDragging] = useState<HomeWidgetId | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = useRef(new Map<HomeWidgetId, HTMLLIElement>());
  const handles = useRef(new Map<HomeWidgetId, HTMLButtonElement>());
  const drag = useRef<{ id: HomeWidgetId; from: number; pointerId: number } | null>(null);
  const dropIndex = useRef<number | null>(null);
  const focusAfter = useRef<HomeWidgetId | null>(null);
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

  useEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    handles.current.get(id)?.focus();
  }, [draft]);

  const show = () => {
    setDraft(layout);
    setError('');
    setDragging(null);
    setDrop(null);
    setAnnouncement('');
    setOpen(true);
  };

  const toggle = (id: HomeWidgetId) => {
    setDraft((current) => ({
      ...current,
      widgets: current.widgets.map((widget) => (widget.id === id ? { ...widget, on: !widget.on } : widget)),
    }));
  };

  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= draft.widgets.length || to >= draft.widgets.length) return;
    const widgets = [...draft.widgets];
    const [item] = widgets.splice(from, 1);
    if (!item) return;
    widgets.splice(to, 0, item);
    setDraft({ ...draft, widgets });
    focusAfter.current = item.id;
    setAnnouncement(`${HOME_WIDGET_META[item.id].label} moved to position ${to + 1} of ${widgets.length}`);
  };

  const updateDrop = (next: number | null) => {
    dropIndex.current = next;
    setDrop(next);
  };

  const startDrag = (event: React.PointerEvent<HTMLButtonElement>, id: HomeWidgetId, from: number) => {
    if (busy || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { id, from, pointerId: event.pointerId };
    setDragging(id);
    updateDrop(null);
  };

  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    // Count the other rows whose midpoint the pointer has passed: that is the dragged row's new index.
    let target = 0;
    draft.widgets.forEach((widget, index) => {
      if (index === current.from) return;
      const row = rows.current.get(widget.id);
      if (!row) return;
      const rect = row.getBoundingClientRect();
      if (event.clientY > rect.top + rect.height / 2) target++;
    });
    updateDrop(target === current.from ? null : target);
  };

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(current.pointerId)) {
      event.currentTarget.releasePointerCapture?.(current.pointerId);
    }
    const target = dropIndex.current;
    drag.current = null;
    setDragging(null);
    updateDrop(null);
    if (target !== null) reorder(current.from, target);
  };

  const cancelDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    drag.current = null;
    setDragging(null);
    updateDrop(null);
  };

  const handleKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (busy) return;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      reorder(index, index - 1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      reorder(index, index + 1);
    }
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

  const dragIndex = dragging ? draft.widgets.findIndex((widget) => widget.id === dragging) : -1;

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
            <p className={styles.intro}>Choose what shows on Home and the order of the widgets. Drag a widget by its handle, or use the up and down arrow keys on its handle.</p>
            <ul className={styles.list}>
              {draft.widgets.map((widget, index) => {
                const meta = HOME_WIDGET_META[widget.id];
                const isDropTarget = drop === index;
                return (
                  <li
                    key={widget.id}
                    ref={(element) => {
                      if (element) rows.current.set(widget.id, element);
                      else rows.current.delete(widget.id);
                    }}
                    className={styles.item}
                    data-widget={widget.id}
                    data-dragging={dragging === widget.id || undefined}
                    data-over={isDropTarget || undefined}
                    data-drop={isDropTarget && dragIndex >= 0 ? (drop < dragIndex ? 'before' : 'after') : undefined}
                  >
                    <button
                      type="button"
                      ref={(element) => {
                        if (element) handles.current.set(widget.id, element);
                        else handles.current.delete(widget.id);
                      }}
                      className={styles.handle}
                      aria-label={`Reorder ${meta.label}`}
                      title="Drag to reorder"
                      disabled={busy}
                      onPointerDown={(event) => startDrag(event, widget.id, index)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={cancelDrag}
                      onKeyDown={(event) => handleKey(event, index)}
                    >
                      <Icon name="grip" />
                    </button>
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
                  </li>
                );
              })}
            </ul>
            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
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
