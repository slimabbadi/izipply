'use client';

import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { Icon } from '@shared-ui/icons';
import { useDisclosure, type FoldState } from '@/lib/use-disclosure';

export { PickBox, SelectionBar } from '@shared-ui/Bulk';

const FOLD_STATES: readonly { state: FoldState; label: string }[] = [
  { state: 'open', label: 'Open' },
  { state: 'compact', label: 'Compact' },
  { state: 'collapsed', label: 'Collapsed' },
];

const FoldExpand = createContext<(() => void) | undefined>(undefined);

/** Opens the enclosing fold when a compact row asks to review its full content. */
export function useFoldExpand() {
  return useContext(FoldExpand);
}

/**
 * A section of a page that folds away. Whether it is open, compact or collapsed is remembered in
 * this browser. Sections without a compact view keep the two states, open and collapsed.
 */
export function Fold({ scope, id, title, count, hint, tools, compact, children }: {
  scope: string;
  id: string;
  title: string;
  count: number;
  hint?: string;
  /** Controls that stay visible when the section is fully open. */
  tools?: React.ReactNode;
  /** A dense summary shown instead of the full body; adds the compact state when given. */
  compact?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { stateOf, setState, setOpen } = useDisclosure(scope);
  const hasCompact = compact !== undefined && compact !== null;
  const saved = stateOf(id);
  const state: FoldState = hasCompact ? saved : (saved === 'collapsed' ? 'collapsed' : 'open');
  const fullOpen = state === 'open';
  const expanded = state !== 'collapsed';

  const change = (next: FoldState) => {
    if (hasCompact) setState(id, next);
    else setOpen(id, next !== 'collapsed');
  };
  const toggle = () => {
    if (!hasCompact) return change(expanded ? 'collapsed' : 'open');
    return change(state === 'open' ? 'compact' : 'open');
  };

  // A link to the section, such as a stat on Today, opens it fully.
  const current = useRef(state);
  current.current = state;
  const show = useCallback((next: FoldState) => {
    if (hasCompact) setState(id, next);
    else setOpen(id, next !== 'collapsed');
  }, [hasCompact, id, setState, setOpen]);
  useEffect(() => {
    const open = () => {
      if (location.hash === `#${id}` && current.current !== 'open') show('open');
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [id, show]);

  const expand = useCallback(() => setState(id, 'open'), [id, setState]);

  const states = hasCompact && (
    <div className="segmented" role="group" aria-label={`${title} view`}>
      {FOLD_STATES.map((option) => (
        <button key={option.state} type="button" aria-pressed={state === option.state} onClick={() => change(option.state)}>
          {option.label}
        </button>
      ))}
    </div>
  );

  return (
    <section id={id} aria-labelledby={`${id}-h`} data-state={state}>
      <div className="group-head" data-tools={fullOpen && tools ? true : undefined}>
        <h3 id={`${id}-h`} className="group">
          <button type="button" className="fold" aria-expanded={expanded} aria-controls={`${id}-body`} onClick={toggle}>
            <Icon name="chevron" />
            {title} <span className="count">{count}</span>
          </button>
        </h3>
        {hasCompact ? (
          <span className="group-tools">
            {fullOpen && tools}
            {states}
          </span>
        ) : fullOpen && tools}
        {hint && fullOpen && <p className="hint">{hint}</p>}
      </div>
      <div id={`${id}-body`} className="fold-body" hidden={!expanded}>
        {hasCompact ? (
          <>
            <div className="fold-compact" hidden={state !== 'compact'}>
              {state === 'compact' && <FoldExpand value={expand}>{compact}</FoldExpand>}
            </div>
            <div className="fold-full" hidden={state !== 'open'}>
              {state !== 'compact' && children}
            </div>
          </>
        ) : children}
      </div>
    </section>
  );
}

/** Switches every section of a page to open, compact or collapsed at once. */
export function FoldAll({ scope, ids }: { scope: string; ids: readonly string[] }) {
  const { stateOf, setManyStates } = useDisclosure(scope);
  return (
    <div className="segmented" role="group" aria-label="All sections">
      {FOLD_STATES.map(({ state, label }) => (
        <button key={state} type="button"
          aria-pressed={ids.length > 0 && ids.every((id) => stateOf(id) === state)}
          onClick={() => setManyStates(ids, state)}>
          {label}
        </button>
      ))}
    </div>
  );
}
