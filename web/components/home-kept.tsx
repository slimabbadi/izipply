'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** What one list still draws. */
interface Held {
  jobs: string[];
  any: boolean;
}

interface Kept {
  /** Jobs a handled row still stands for, so no other list on Home shows them a second time. */
  jobs: ReadonlySet<string>;
  /** A handled row is on the page, about a job or not. */
  any: boolean;
  report: (source: string, now: Held) => void;
}

const KeptContext = createContext<Kept>({ jobs: new Set(), any: false, report: () => undefined });

/**
 * A row the owner just handled stays where it was until they leave Home, though the server has already moved the job
 * to another list. This is how the other lists know to wait with it.
 */
export function HomeKept({ children }: { children: ReactNode }) {
  const [bySource, setBySource] = useState<Record<string, Held>>({});
  const report = useCallback((source: string, held: Held) => setBySource((now) => ({ ...now, [source]: held })), []);
  const value = useMemo(() => {
    const lists = Object.values(bySource);
    return { jobs: new Set(lists.flatMap(({ jobs }) => jobs)), any: lists.some(({ any }) => any), report };
  }, [bySource, report]);
  return <KeptContext value={value}>{children}</KeptContext>;
}

export const useKeptJobs = () => useContext(KeptContext).jobs;

/** Shown only while no handled row is on the page, so it can't push one down. */
export function UnlessKept({ children }: { children: ReactNode }) {
  return useContext(KeptContext).any ? null : children;
}

interface HeldRow<Row, State> {
  row: Row;
  jobId: string;
  /** Null once it is open again and only waits for the server to list it. */
  state: State | null;
}

/**
 * One list whose handled rows stay in place. `list` is what to draw: a row with a state was handled here. `rows` is the
 * server's list, which drops a row as soon as it is saved.
 */
export function useSettled<Row extends { id: string }, State>(source: string, rows: readonly Row[], compare: (a: Row, b: Row) => number) {
  const [held, setHeld] = useState<ReadonlyMap<string, HeldRow<Row, State>>>(() => new Map());
  const { report } = useContext(KeptContext);

  const listed = new Set(rows.map((row) => row.id));
  const list = [
    ...rows.map((row) => ({ row, state: held.get(row.id)?.state ?? null })),
    ...[...held.values()].filter(({ row }) => !listed.has(row.id)),
  ].sort((a, b) => compare(a.row, b.row));

  // Also after `reopen`: the server's list can arrive before the owner's Undo has finished here.
  useEffect(() => {
    setHeld((now) => {
      const back = rows.filter((row) => now.get(row.id)?.state === null);
      if (!back.length) return now;
      const next = new Map(now);
      for (const row of back) next.delete(row.id);
      return next;
    });
  }, [rows, held]);

  const jobs = [...new Set([...held.values()].map((entry) => entry.jobId))].filter(Boolean).join('\n');
  const any = held.size > 0;
  useEffect(() => report(source, { jobs: jobs ? jobs.split('\n') : [], any }), [report, source, jobs, any]);

  const change = (id: string, to: (entry: HeldRow<Row, State>) => HeldRow<Row, State> | null) => setHeld((now) => {
    const entry = now.get(id);
    if (!entry) return now;
    const next = new Map(now);
    const changed = to(entry);
    if (changed) next.set(id, changed);
    else next.delete(id);
    return next;
  });

  return {
    list,
    /** The owner handled this row. */
    settle: (row: Row, jobId: string, state: State) => setHeld((now) => new Map(now).set(row.id, { row, jobId, state })),
    update: (id: string, patch: Partial<State>) => change(id, (entry) => ({ ...entry, state: entry.state && { ...entry.state, ...patch } })),
    /** Open again: it stays drawn until the server lists it. */
    reopen: (id: string) => change(id, (entry) => ({ ...entry, state: null })),
    /** Back to whatever the server says. */
    drop: (id: string) => change(id, () => null),
  };
}
