'use client';

import { useId, useState } from 'react';
import { HomeOpener, HomeRow, HomeSection } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { plural, useBulkTask } from '@/components/use-bulk';
import { Button } from '@/components/ui/button';
import { markAdditionsSeenAction, undoAdditionsAction } from '@/lib/actions';
import type { AutomaticAddition } from '@/lib/mcp/automatic';

export type AddedItem = Omit<AutomaticAddition, 'addedAt'> & { when: string };

/** What agents added without a click, because the owner chose that in Settings. It stays until they have seen it. */
export function AddedForYou({ items }: { items: AddedItem[] }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { busy, saving, run, show } = useBulkTask();
  if (!items.length) return null;
  const agents = new Set(items.map((item) => item.tokenName));
  const ids = items.map((item) => item.id);

  const undo = (which: string[]) => run(async () => {
    const { undone } = await undoAdditionsAction(which, 'dismissed');
    const left = which.length - undone.length;
    const kept = left ? ` ${left} changed since, so ${left === 1 ? 'it stays' : 'they stay'}.` : '';
    show(undone.length ? `Moved ${plural(undone.length, 'job')} to Trash.${kept}` : `Nothing undone.${kept}`);
  }, which);
  const seen = () => run(async () => {
    await markAdditionsSeenAction(ids);
  }, ids);

  return (
    <HomeSection id="added" title="Added for you" count={items.length} by={agents.size === 1 ? [...agents][0] : undefined}
      tool={(
        <span className="flex flex-wrap items-center gap-1">
          <HomeOpener open={open} panel={panel} label={`${open ? 'Close' : 'Review'} what was added for you`} onToggle={() => setOpen(!open)}>{open ? 'Close' : 'Review'}</HomeOpener>
          <Button variant="quiet" className="h-8" disabled={busy} onClick={() => undo(ids)}>{items.length === 1 ? 'Undo' : 'Undo all'}</Button>
          <Button className="h-8 px-3" disabled={busy} onClick={seen}>Got it</Button>
        </span>
      )}
    >
      {open && (
        <HomeRows id={panel}>
          {items.map((item) => (
            <HomeRow
              key={item.id}
              busy={saving.has(item.id)}
              name={item.company || item.title || 'Unnamed job'}
              sub={item.company && item.title}
              href={`/jobs/${item.jobId}`}
              what={item.receipt ? 'Receipt filed' : 'No receipt yet'}
              when={item.when}
              act={<Button variant="quiet" className="h-8" disabled={saving.has(item.id)} aria-label={`Undo adding ${item.company || item.title}`} onClick={() => undo([item.id])}>Undo</Button>}
            />
          ))}
        </HomeRows>
      )}
    </HomeSection>
  );
}
