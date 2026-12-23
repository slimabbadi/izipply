'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { Icon } from '@shared-ui/icons';
import { useNotice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { saveHomeLayoutAction } from '@/lib/actions';
import { alwaysShown, DEFAULT_HOME_LAYOUT, HOME_SECTION_LABEL, type HomeLayout, type HomeSectionId, type HomeSectionSetting } from '@/lib/home-layout';
import { keepDraft, SAVE_FAILED } from '@/lib/keep-draft';
import styles from './home-customize.module.css';

/** Lets the owner put Home's sections in their own order and hide the ones they don't use. Saved on the server. */
export function HomeCustomize({ layout }: { layout: HomeLayout }) {
  const [draft, setDraft] = useState<HomeLayout | null>(null);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  // A drag let go outside the dialog also clicks the backdrop, so only a press that began there closes it.
  const pressedBackdrop = useRef(false);
  const notice = useNotice();
  const titleId = useId();

  // The dialog element stays in the page, so closing it gives the focus back to the button.
  const open = () => {
    setDraft(layout);
    setError('');
    dialog.current?.showModal();
  };
  const close = () => {
    dialog.current?.close();
    setDraft(null);
  };
  const save = () => start(async () => {
    setError('');
    const saved = await keepDraft(saveHomeLayoutAction(draft).then(() => true), false);
    if (!saved) return setError(SAVE_FAILED);
    close();
    notice('Home layout saved.');
  });

  return (
    <>
      <Button variant="quiet" className="h-8 -mr-2" aria-haspopup="dialog" onClick={open}>Customize</Button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) close();
        }}
        onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget; }}
        onClick={(event) => {
          if (event.target === event.currentTarget && pressedBackdrop.current && !busy) close();
        }}
      >
        {draft && (
          <div className={styles.body}>
            <header>
              <h2 id={titleId} className={styles.title}>Customize Home</h2>
              <p className={styles.hint}>Drag a section by its handle, or press the up and down arrow keys on it. An empty section stays out until it has something to show.</p>
            </header>
            <SectionList title="Sections" sections={draft.main} busy={busy} onChange={(main) => setDraft({ ...draft, main })} />
            <SectionList title="Beside Waiting to hear" sections={draft.side} busy={busy} onChange={(side) => setDraft({ ...draft, side })} />
            {error && <p role="alert" className="problem">{error}</p>}
            <div className={styles.foot}>
              <Button variant="quiet" className="-ml-2" disabled={busy} onClick={() => setDraft(DEFAULT_HOME_LAYOUT)}>Reset to default</Button>
              <span>
                <Button disabled={busy} onClick={close}>Cancel</Button>
                <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save layout'}</Button>
              </span>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

/** One list the owner sorts by dragging or with the arrow keys. A dragged row takes its new place as it passes the others. */
function SectionList({ title, sections, busy, onChange }: {
  title: string;
  sections: HomeSectionSetting[];
  busy: boolean;
  onChange: (sections: HomeSectionSetting[]) => void;
}) {
  const [dragging, setDragging] = useState<HomeSectionId | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRef<HomeSectionId | null>(null);
  const before = useRef(sections);
  const pointer = useRef(0);
  const titleId = useId();

  // Moving a row in the page drops its focus, and the next arrow key has to land on it.
  useEffect(() => {
    if (!refocus.current) return;
    list.current?.querySelector<HTMLElement>(`[data-section="${refocus.current}"] button`)?.focus();
    refocus.current = null;
  }, [sections]);

  const move = (id: HomeSectionId, to: number) => {
    const from = sections.findIndex((section) => section.id === id);
    if (to === from || to < 0 || to >= sections.length) return;
    const next = sections.filter((section) => section.id !== id);
    next.splice(to, 0, sections[from]!);
    refocus.current = id;
    setSaid(`${HOME_SECTION_LABEL[id]}, position ${to + 1} of ${sections.length}`);
    onChange(next);
  };

  // While a row is held, the whole window follows it: the row itself moves in the page, which would end a capture on it.
  const track = useRef({ move, onChange, busy });
  useEffect(() => { track.current = { move, onChange, busy }; });
  useEffect(() => {
    if (!dragging) return;
    // Another finger, or a move after Save was pressed, changes nothing.
    const held = (event: PointerEvent) => event.pointerId === pointer.current;
    const over = (event: PointerEvent) => {
      if (!held(event) || track.current.busy) return;
      const rows = [...(list.current?.children ?? [])].filter((row) => row.getAttribute('data-section') !== dragging);
      track.current.move(dragging, rows.filter((row) => {
        const box = row.getBoundingClientRect();
        return event.clientY > box.top + box.height / 2;
      }).length);
    };
    const drop = (event: PointerEvent) => { if (held(event)) setDragging(null); };
    const abandon = (event: PointerEvent) => {
      if (!held(event)) return;
      if (!track.current.busy) track.current.onChange(before.current);
      setDragging(null);
    };
    window.addEventListener('pointermove', over);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', abandon);
    return () => {
      window.removeEventListener('pointermove', over);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', abandon);
    };
  }, [dragging]);

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.group}>{title}</h3>
      <ul ref={list} className={styles.list}>
        {sections.map(({ id, on }, index) => (
          <li key={id} className={styles.item} data-section={id} data-dragging={dragging === id || undefined} data-off={!on || undefined}>
            <button
              type="button"
              className={styles.handle}
              aria-label={`Move ${HOME_SECTION_LABEL[id]}`}
              disabled={busy}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.focus();
                before.current = sections;
                pointer.current = event.pointerId;
                setDragging(id);
              }}
              onKeyDown={(event) => {
                const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                if (!step) return;
                event.preventDefault();
                move(id, index + step);
              }}
            >
              <Icon name="grip" />
            </button>
            {alwaysShown(id) ? (
              <span className={styles.name}>{HOME_SECTION_LABEL[id]}<span className={styles.always}>Always shown</span></span>
            ) : (
              <label className={styles.name}>
                {HOME_SECTION_LABEL[id]}
                <input
                  type="checkbox"
                  checked={on}
                  aria-label={`Show ${HOME_SECTION_LABEL[id]}`}
                  disabled={busy}
                  onChange={() => onChange(sections.map((section) => (section.id === id ? { id, on: !on } : section)))}
                />
              </label>
            )}
          </li>
        ))}
      </ul>
      <p className="sr-only" role="status">{said}</p>
    </section>
  );
}
