'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@shared/safe-storage';

/** How much of a foldable section is shown: the full body, a compact summary, or only its heading. */
export type FoldState = 'open' | 'compact' | 'collapsed';

const listeners = new Set<() => void>();
const keyOf = (scope: string) => `jobfill:fold:${scope}`;
const STATES: readonly FoldState[] = ['open', 'compact', 'collapsed'];

const read = (scope: string): string => readStorage('local', keyOf(scope)) ?? '';

const isState = (value: unknown): value is FoldState => typeof value === 'string' && (STATES as readonly string[]).includes(value);

/** Reads saved states, upgrading older booleans (open / folded) and dropping anything else. */
function parse(raw: string): Record<string, FoldState> {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const saved: Record<string, FoldState> = Object.create(null);
    for (const [id, entry] of Object.entries(value)) {
      if (isState(entry)) saved[id] = entry;
      else if (entry === true) saved[id] = 'open';
      else if (entry === false) saved[id] = 'collapsed';
    }
    return saved;
  } catch {
    return {};
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * Which sections of a page are shown, and how much of each, kept in localStorage per scope: open,
 * compact, or collapsed. Older saved booleans still read as open or collapsed. Until the saved
 * choice is read, and where storage is blocked, sections use the default they are asked about.
 */
export function useDisclosure(scope: string) {
  const raw = useSyncExternalStore(subscribe, () => read(scope), () => '');
  const saved = useMemo(() => parse(raw), [raw]);
  const stateOf = useCallback((id: string, fallback: FoldState = 'open'): FoldState => saved[id] ?? fallback, [saved]);
  const write = useCallback((entries: readonly (readonly [string, FoldState])[]) => {
    const next = { ...parse(read(scope)), ...Object.fromEntries(entries) };
    if (!writeStorage('local', keyOf(scope), JSON.stringify(next))) return false;
    for (const listener of listeners) listener();
    return true;
  }, [scope]);
  const setManyStates = useCallback((ids: readonly string[], state: FoldState) =>
    write(ids.map((id) => [id, state] as const)), [write]);
  const setState = useCallback((id: string, state: FoldState) => setManyStates([id], state), [setManyStates]);
  const isOpen = useCallback((id: string, fallback = true) => stateOf(id, fallback ? 'open' : 'collapsed') === 'open', [stateOf]);
  const setMany = useCallback((ids: readonly string[], open: boolean) => setManyStates(ids, open ? 'open' : 'collapsed'), [setManyStates]);
  const setOpen = useCallback((id: string, open: boolean) => setMany([id], open), [setMany]);
  return { stateOf, setState, setManyStates, isOpen, setOpen, setMany };
}
