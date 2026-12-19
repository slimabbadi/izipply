'use client';

import { useEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { useDisclosure } from '@/lib/use-disclosure';

export { PickBox, SelectionBar } from '@shared-ui/Bulk';

/** A section of a page that folds away. Whether it is open is remembered in this browser. */
export function Fold({ scope, id, title, count, hint, tools, children }: {
  scope: string;
  id: string;
  title: string;
  count: number;
  hint?: string;
  /** Controls that stay visible when the section is folded. */
  tools?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { isOpen, setOpen } = useDisclosure(scope);
  const open = isOpen(id);

  // A link to the section, such as a stat on Today, opens it.
  const opened = useRef(open);
  opened.current = open;
  useEffect(() => {
    const show = () => {
      if (location.hash === `#${id}` && !opened.current) setOpen(id, true);
    };
    show();
    window.addEventListener('hashchange', show);
    return () => window.removeEventListener('hashchange', show);
  }, [id, setOpen]);

  return (
    <Card asChild>
      <section id={id} aria-labelledby={`${id}-h`} data-fold>
        <CardHeader className={cn('group-head', !open && 'pb-5')} data-tools={open && tools ? true : undefined}>
          <h3 id={`${id}-h`} className="group">
            <button type="button" className="fold" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(id, !open)}>
              <ChevronRight className="icon" size={16} aria-hidden />
              {title} <span className="count">{count}</span>
            </button>
          </h3>
          {open && tools && <CardAction className="group-tools-slot">{tools}</CardAction>}
          {hint && open && <CardDescription className="hint">{hint}</CardDescription>}
        </CardHeader>
        <CardContent id={`${id}-body`} className={cn('fold-body grid gap-3', FLUSH_ROWS)} hidden={!open}>{children}</CardContent>
      </section>
    </Card>
  );
}

/**
 * Lists and reply cards inside a section run edge to edge, divided by hairlines, as rows of the card
 * rather than cards inside a card (the approved Home design in Doop, frame 17R-at_oxd).
 */
const FLUSH_ROWS = cn(
  '[&_.list]:-mx-5 [&_.list]:rounded-none [&_.list]:border-x-0 [&_.list]:bg-transparent',
  '[&_.list:last-child]:-mb-5 [&_.list:last-child]:border-b-0',
  '[&_.replies]:-mx-5 [&_.replies]:-mb-5 [&_.replies]:gap-0',
  '[&_.reply]:rounded-none [&_.reply]:border-x-0 [&_.reply]:border-b-0 [&_.reply]:bg-transparent',
);

/** Folds or unfolds every section of a page at once. */
export function FoldAll({ scope, ids }: { scope: string; ids: readonly string[] }) {
  const { isOpen, setMany } = useDisclosure(scope);
  const allFolded = ids.every((id) => !isOpen(id));
  return (
    <button type="button" className="btn quiet" onClick={() => setMany(ids, allFolded)}>
      {allFolded ? 'Expand all' : 'Collapse all'}
    </button>
  );
}
