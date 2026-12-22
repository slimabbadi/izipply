import { useLayoutEffect, useRef, useState } from 'react';
import { jobKey } from '@/content/jobs-in-view';
import type { PlacesMessage } from '@/content/jobs-in-view';
import type { JobRow } from '@/lib/jobs-in-view';

/**
 * What the owner knows about each job, drawn in the panel at the height of that job's card in the page beside it.
 * The page and the panel end at the same bottom edge, so heights are measured from there.
 */
export function LinedUpJobs({ rows, view, boardLink, onPick, onOpen }: {
  rows: JobRow[];
  view: PlacesMessage;
  boardLink: (row: JobRow) => string | undefined;
  onPick: (id: string) => void;
  onOpen: (url: string) => void;
}) {
  const region = useRef<HTMLElement>(null);
  const [frame, setFrame] = useState({ top: 0, height: 0, ratio: 1 });
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    const measure = () => setFrame({ top: element.getBoundingClientRect().top + element.clientTop, height: innerHeight, ratio: devicePixelRatio });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = view.ratio / frame.ratio;
  /** A height in the page as one inside this region. */
  const inPanel = (y: number) => frame.height - (view.height - y) * scale - frame.top;
  const [top, bottom] = view.clip.map(inPanel) as [number, number];
  const byKey = new Map(rows.map((row) => [jobKey(row), row]));
  return (
    <section ref={region} className="side-line-up" aria-label="Jobs beside this panel">
      <ul style={{ clipPath: `rect(${Math.max(0, top)}px auto ${bottom}px 0)` }}>
        {view.places.map(([key, y, height]) => {
          const row = byKey.get(key);
          if (!row) return null;
          const board = boardLink(row);
          const name = [row.title, row.company].filter(Boolean).join(' at ');
          return (
            <li
              key={key}
              className="side-line"
              data-tone={row.tone ?? 'new'}
              data-possible={row.possible || undefined}
              style={{ height: height * scale, transform: `translateY(${inPanel(y)}px)` }}
            >
              <button type="button" className="side-line-open" disabled={!row.id} onClick={() => { if (row.id) onPick(row.id); }}>
                <span className="sr-only">{name}: </span>
                {(row.label ?? 'New to you').split(' · ').map((part) => <span key={part} className="side-line-part">{part}</span>)}
              </button>
              {board && (
                <button type="button" className="side-job-board" aria-label={`Open ${name} in izipply`} onClick={() => onOpen(board)}>Open in izipply</button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
